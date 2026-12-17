// Markdown básico para texto que viene de un modelo (Chef, Dictado, Ticket, orquesta).
// Parser puro: devuelve bloques e inline como datos; la app los pinta con React.
// Nunca se interpreta HTML: todo sale como texto.

const quoteRe = /^["'“”«»‘’]+|["'“”«»‘’]+$/g;
const unquote = (s) => s.trim().replace(quoteRe, '').trim();

// Inline: **negrita**, __negrita__, *itálica*, _itálica_, `código`.
export const parseInline = (text) => {
    const out = [];
    const re = /(\*\*|__)(?=\S)([\s\S]*?\S)\1|(\*|_)(?=\S)([^*_\n]*?\S)\3(?![\p{L}\p{N}])|`([^`\n]+)`/gu;
    let last = 0, m;
    while ((m = re.exec(text))) {
        // _ dentro de palabras (snake_case) no es itálica.
        if (m[3] === '_' && m.index > 0 && /[\p{L}\p{N}]/u.test(text[m.index - 1])) continue;
        if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
        if (m[1]) out.push({ t: 'strong', c: parseInline(m[2]) });
        else if (m[3]) out.push({ t: 'em', c: parseInline(m[4]) });
        else out.push({ t: 'code', v: m[5] });
        last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
    return out.map((n) => (n.t === 'text' ? { ...n, v: n.v.replace(/\*\*|__/g, '') } : n)).filter((n) => n.t !== 'text' || n.v);
};

// Texto plano sin marcas (para títulos y pasos del modo paso a paso).
export const inlineText = (nodes) => nodes.map((n) => (n.c ? inlineText(n.c) : n.t === 'br' ? ' ' : n.v)).join('');
export const stripInline = (text) => inlineText(parseInline(String(text || '')));

// Pasos numerados de una receta, ya sin marcas.
export const recipeSteps = (text) => parseMarkdown(text).filter((b) => b.t === 'ol').flatMap((b) => b.items.map(inlineText)).map((s) => s.trim()).filter(Boolean);

// Título: quita #, marcas y comillas sobrantes («**"Título"**» → «Título»).
export const cleanTitle = (text) => unquote(stripInline(String(text || '').replace(/^\s*#+\s*/, '')));

const isBoldLine = (s) => /^(\*\*|__)[\s\S]+\1:?$/.test(s);

// Bloques: h (nivel 1-3), p (líneas unidas con salto), ol, ul, hr.
export const parseMarkdown = (text) => {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let para = null, list = null;
    const close = () => { para = null; list = null; };
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) { close(); continue; }
        let m;
        if (/^([-*_])\1{2,}$/.test(line.replace(/\s/g, ''))) { close(); blocks.push({ t: 'hr' }); continue; }
        if ((m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/))) {
            close(); blocks.push({ t: 'h', level: Math.min(m[1].length, 3), c: parseInline(unquote(m[2])) }); continue;
        }
        if ((m = line.match(/^(\d{1,3})[.)]\s+(.*)$/))) {
            if (!list || list.t !== 'ol') { para = null; list = { t: 'ol', start: Number(m[1]), items: [] }; blocks.push(list); }
            list.items.push(parseInline(m[2])); continue;
        }
        if ((m = line.match(/^[-*•+]\s+(.*)$/))) {
            if (!list || list.t !== 'ul') { para = null; list = { t: 'ul', items: [] }; blocks.push(list); }
            list.items.push(parseInline(m[1])); continue;
        }
        // Línea sola en negritas = título (con o sin comillas alrededor); si abre el texto, es el principal.
        if (isBoldLine(line) && !para) {
            close(); blocks.push({ t: 'h', level: blocks.length ? 3 : 1, c: parseInline(unquote(stripInline(line).replace(/:$/, ''))) }); continue;
        }
        // Continuación de un elemento de lista sin línea en blanco: se suma al último.
        if (list && raw.match(/^\s{2,}/)) {
            const items = list.items; items[items.length - 1] = [...items[items.length - 1], { t: 'br' }, ...parseInline(line)]; continue;
        }
        list = null;
        if (!para) { para = { t: 'p', lines: [] }; blocks.push(para); }
        para.lines.push(parseInline(line));
    }
    return blocks;
};
