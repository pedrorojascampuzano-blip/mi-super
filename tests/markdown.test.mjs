// La respuesta de Chef/Dictado/Ticket/orquesta llega en markdown y se pinta formateada
// (reporte TickTrack 2026-12-16_182823-b4d99c: «está chafa el formato»).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseMarkdown, parseInline, cleanTitle, recipeSteps, stripInline } from '../src/markdown.js';
import { ROOT, startServer, launch, openApp } from './helpers.mjs';

export const RECETA = `**"Operación Limpieza de Refri: Pasta Fantasma con Croquetas de Gato (mentira, no hay gato)"**

1. Pon a hervir **agua con sal** en una olla grande.
2. Mientras, pica la cebolla y el *ajo* finito.
3. Cuece la pasta 9 minutos y escúrrela.

Ingredientes extra:
- Queso parmesano
- Pimienta negra

### Tip
Si sobra, va al tupper.`;

test('parseInline: negritas, itálicas y código; _ dentro de palabras no es itálica', () => {
    assert.deepEqual(parseInline('a **b** c *d* `e`'), [
        { t: 'text', v: 'a ' }, { t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' c ' },
        { t: 'em', c: [{ t: 'text', v: 'd' }] }, { t: 'text', v: ' ' }, { t: 'code', v: 'e' },
    ]);
    assert.equal(stripInline('mi_super_lista y 2 * 3 * 4'), 'mi_super_lista y 2 * 3 * 4');
    assert.equal(stripInline('**sin cerrar'), 'sin cerrar');
});

test('parseMarkdown arma título, lista numerada, viñetas, encabezado y párrafos', () => {
    const b = parseMarkdown(RECETA);
    assert.deepEqual(b.map((x) => x.t), ['h', 'ol', 'p', 'ul', 'h', 'p']);
    assert.equal(stripInline(b[0].c.map((n) => n.v).join('')), 'Operación Limpieza de Refri: Pasta Fantasma con Croquetas de Gato (mentira, no hay gato)');
    assert.equal(b[1].items.length, 3);
    assert.equal(b[1].start, 1);
    assert.deepEqual(b[1].items[0][1], { t: 'strong', c: [{ t: 'text', v: 'agua con sal' }] });
    assert.equal(b[3].items.length, 2);
    assert.equal(b[0].level, 1);
    assert.equal(b[4].level, 3);
    assert.equal(parseMarkdown('hola\n\n**Nota**')[1].level, 3);
});

test('parseMarkdown junta líneas de un párrafo y separa por línea en blanco', () => {
    const b = parseMarkdown('uno\ndos\n\ntres');
    assert.deepEqual(b.map((x) => [x.t, x.lines.length]), [['p', 2], ['p', 1]]);
});

test('parseMarkdown nunca interpreta HTML', () => {
    const b = parseMarkdown('<img src=x onerror=alert(1)> **hola**');
    assert.equal(b[0].lines[0][0].v, '<img src=x onerror=alert(1)> ');
});

test('cleanTitle quita #, negritas y comillas sobrantes; recipeSteps saca pasos limpios', () => {
    assert.equal(cleanTitle('**"Pasta Fantasma"**'), 'Pasta Fantasma');
    assert.equal(cleanTitle('# «Tacos de lo que hay»'), 'Tacos de lo que hay');
    assert.deepEqual(recipeSteps(RECETA), ['Pon a hervir agua con sal en una olla grande.', 'Mientras, pica la cebolla y el ajo finito.', 'Cuece la pasta 9 minutos y escúrrela.']);
});

let server, browser;
before(async () => { server = await startServer(); browser = await launch(); });
after(async () => { await browser?.close(); server?.srv.close(); });

test('Chef pinta la receta formateada: sin ** ni comillas, con lista numerada', async () => {
    const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/items.json'), 'utf8'));
    const { page, errors } = await openApp(browser, server.url, {
        items, extra: { gem_key: 'test-key' },
        mock: { 'generativelanguage.googleapis.com': { candidates: [{ content: { parts: [{ text: RECETA }] } }] } },
    });
    await page.click('[aria-label="Más"]');
    await page.waitForSelector('.ms-menu-item');
    await page.evaluate(() => [...document.querySelectorAll('.ms-menu-item')].find((b) => /Qué cocino/.test(b.textContent)).click());
    await page.waitForSelector('[data-testid="ai-result"] ol', { timeout: 10000 });
    const r = await page.$eval('[data-testid="ai-result"]', (el) => ({
        txt: el.textContent, h: el.querySelector('.ms-md-h')?.textContent, li: el.querySelectorAll('ol li').length,
        ul: el.querySelectorAll('ul li').length, strong: el.querySelectorAll('strong').length, em: el.querySelectorAll('em').length,
        ws: getComputedStyle(el).whiteSpace, listStyle: getComputedStyle(el.querySelector('ol')).listStyleType,
        overflow: el.scrollWidth > el.clientWidth,
    }));
    assert.doesNotMatch(r.txt, /\*\*|"Operación/);
    assert.equal(r.h, 'Operación Limpieza de Refri: Pasta Fantasma con Croquetas de Gato (mentira, no hay gato)');
    assert.equal(r.li, 3);
    assert.equal(r.ul, 2);
    assert.ok(r.strong >= 1 && r.em >= 1);
    assert.equal(r.ws, 'normal');
    assert.equal(r.listStyle, 'decimal');
    assert.equal(r.overflow, false);
    // El paso a paso usa el título y los pasos limpios.
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Ver paso a paso').click());
    await page.waitForSelector('[data-testid="recipe"]');
    const wiz = await page.$eval('[data-testid="recipe"]', (el) => el.textContent);
    assert.match(wiz, /Pon a hervir agua con sal/);
    assert.doesNotMatch(wiz, /\*\*|"/);
    if (process.env.MD_SHOTS) await page.screenshot({ path: process.env.MD_SHOTS + '/wizard-390.png' });
    assert.deepEqual(errors.filter((e) => !/favicon|net::/.test(e)), []);
    await page.close();
});
