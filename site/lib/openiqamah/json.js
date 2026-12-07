// Reads a document as SPEC §3.1 requires: UTF-8 without a byte order mark (json-utf8), and I-JSON, RFC 7493
// (json-ijson). JSON.parse can't be used: it lets the last of two members with the same name win, and accepts
// unpaired surrogates, where other parsers differ.
export class JsonError extends Error {
    rule;
    constructor(rule, message) {
        super(message);
        this.rule = rule;
        this.name = 'JsonError';
    }
}
/** Decodes UTF-8 bytes, refusing a byte order mark and anything that is not UTF-8. */
export function decodeUtf8(bytes) {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        throw new JsonError('json-utf8', 'The document starts with a byte order mark.');
    }
    try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    }
    catch {
        throw new JsonError('json-utf8', 'The document is not valid UTF-8.');
    }
}
const MAX_DEPTH = 128;
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
/** Parses I-JSON: JSON with unique member names, no unpaired surrogates, and numbers a double can hold. */
export function parseIJson(text) {
    let i = 0;
    const fail = (message) => {
        throw new JsonError('json-ijson', `${message}, at character ${i}.`);
    };
    const space = () => {
        for (let c = text.charCodeAt(i); c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d; c = text.charCodeAt(++i))
            ;
    };
    const literal = (word, result) => {
        if (!text.startsWith(word, i))
            fail('Not JSON');
        i += word.length;
        return result;
    };
    const hex4 = () => {
        const digits = text.slice(i, i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(digits))
            fail('Bad \\u escape');
        i += 4;
        return parseInt(digits, 16);
    };
    const string = () => {
        i++; // the opening quote
        let out = '';
        for (;;) {
            const c = text.charCodeAt(i);
            if (Number.isNaN(c))
                fail('Unterminated string');
            if (c === 0x22) {
                i++;
                return out;
            }
            if (c < 0x20)
                fail('Control character in a string');
            if (c === 0x5c) {
                const e = text[i + 1];
                i += 2;
                const simple = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
                if (e !== undefined && e in simple) {
                    out += simple[e];
                }
                else if (e === 'u') {
                    const unit = hex4();
                    if (unit >= 0xd800 && unit <= 0xdbff) {
                        if (text[i] !== '\\' || text[i + 1] !== 'u')
                            fail('Unpaired surrogate');
                        i += 2;
                        const low = hex4();
                        if (low < 0xdc00 || low > 0xdfff)
                            fail('Unpaired surrogate');
                        out += String.fromCharCode(unit, low);
                    }
                    else if (unit >= 0xdc00 && unit <= 0xdfff) {
                        fail('Unpaired surrogate');
                    }
                    else {
                        out += String.fromCharCode(unit);
                    }
                }
                else {
                    fail('Bad escape in a string');
                }
                continue;
            }
            if (c >= 0xd800 && c <= 0xdbff) {
                const next = text.charCodeAt(i + 1);
                if (!(next >= 0xdc00 && next <= 0xdfff))
                    fail('Unpaired surrogate');
                out += text.slice(i, i + 2);
                i += 2;
                continue;
            }
            if (c >= 0xdc00 && c <= 0xdfff)
                fail('Unpaired surrogate');
            out += text[i];
            i++;
        }
    };
    const number = () => {
        NUMBER.lastIndex = i;
        const match = NUMBER.exec(text);
        if (!match)
            return fail('Not JSON');
        i += match[0].length;
        const n = Number(match[0]);
        if (!Number.isFinite(n))
            fail('Number too large');
        return n;
    };
    const value = (depth) => {
        if (depth > MAX_DEPTH)
            fail('Nested too deeply');
        space();
        const c = text[i];
        if (c === '{') {
            i++;
            const object = {};
            const names = new Set();
            space();
            if (text[i] === '}') {
                i++;
                return object;
            }
            for (;;) {
                space();
                if (text[i] !== '"')
                    fail('Expected a member name');
                const name = string();
                if (names.has(name))
                    fail(`Duplicate member name ${JSON.stringify(name)}`);
                names.add(name);
                space();
                if (text[i] !== ':')
                    fail('Expected ":"');
                i++;
                // defineProperty, so that a member named __proto__ is data, not the object's prototype.
                Object.defineProperty(object, name, { value: value(depth + 1), enumerable: true, writable: true, configurable: true });
                space();
                if (text[i] === ',') {
                    i++;
                    continue;
                }
                if (text[i] === '}') {
                    i++;
                    return object;
                }
                fail('Expected "," or "}"');
            }
        }
        if (c === '[') {
            i++;
            const array = [];
            space();
            if (text[i] === ']') {
                i++;
                return array;
            }
            for (;;) {
                array.push(value(depth + 1));
                space();
                if (text[i] === ',') {
                    i++;
                    continue;
                }
                if (text[i] === ']') {
                    i++;
                    return array;
                }
                fail('Expected "," or "]"');
            }
        }
        if (c === '"')
            return string();
        if (c === 't')
            return literal('true', true);
        if (c === 'f')
            return literal('false', false);
        if (c === 'n')
            return literal('null', null);
        if (c === '-' || (c !== undefined && c >= '0' && c <= '9'))
            return number();
        return fail(c === undefined ? 'Unexpected end of the document' : 'Not JSON');
    };
    const result = value(0);
    space();
    if (i !== text.length)
        fail('Unexpected text after the document');
    return result;
}
