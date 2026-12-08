function ucs2length(str) {
    let length = 0;
    for (let pos = 0; pos < str.length; length++) {
        const value = str.charCodeAt(pos++);
        if (value >= 0xd800 && value <= 0xdbff && pos < str.length && (str.charCodeAt(pos) & 0xfc00) === 0xdc00)
            pos++;
    }
    return length;
}
const schema31 = { "$schema": "https://json-schema.org/draft/2020-12/schema", "$id": "https://openiqamah.org/draft/0.3.json", "title": "Open Iqamah feed, version 0.3 (draft)", "description": "A masjid's iqamah times. See SPEC.md. A draft: it may change until 0.3 is released.", "type": "object", "required": ["openiqamah", "masjid", "updatedAt", "days"], "properties": { "openiqamah": { "const": "0.3" }, "masjid": { "$ref": "#/$defs/masjid" }, "updatedAt": { "$ref": "#/$defs/dateTime" }, "calculation": { "$ref": "#/$defs/calculation" }, "days": { "type": "array", "minItems": 1, "maxItems": 400, "items": { "$ref": "#/$defs/day" } }, "jumuah": { "type": "array", "maxItems": 200, "items": { "$ref": "#/$defs/jumuah" } }, "special": { "type": "array", "maxItems": 100, "items": { "$ref": "#/$defs/special" } } }, "patternProperties": { "^x-": {} }, "additionalProperties": false, "$defs": { "text": { "description": "Plain text on one line: no control characters, line breaks or bidirectional formatting characters (SPEC 3.10).", "$comment": "U+2028, U+2029, U+202A to U+202E and U+2066 to U+2069 are in the pattern as the characters themselves, written here as JSON escapes: not every regular expression engine reads \\u escapes (RE2 and PCRE do not). Compile the pattern for Unicode code points, not bytes.", "type": "string", "pattern": "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, "date": { "type": "string", "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" }, "time": { "type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, "lateTime": { "description": "A time that may be after midnight: HH 24 to 29 is (HH-24):MM on the next date (SPEC 3.4).", "type": "string", "pattern": "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, "dateTime": { "description": "RFC 3339, with seconds and with Z or an offset.", "type": "string", "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" }, "masjid": { "type": "object", "required": ["name", "timezone"], "properties": { "name": { "type": "string", "$ref": "#/$defs/text", "minLength": 1, "maxLength": 200 }, "timezone": { "type": "string", "pattern": "^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$", "maxLength": 64 }, "website": { "description": "An https:// URL with a host and no user name or password. No spaces or the characters that text forbids.", "type": "string", "pattern": "^https://[^/?#@\\\\\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]+([/?#][^\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*)?$", "maxLength": 2048 }, "address": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 }, "latitude": { "type": "number", "minimum": -90, "maximum": 90 }, "longitude": { "type": "number", "minimum": -180, "maximum": 180 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "calculation": { "type": "object", "properties": { "method": { "type": "string", "$ref": "#/$defs/text", "maxLength": 50 }, "asr": { "enum": ["standard", "hanafi"] } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "prayer": { "type": "object", "required": ["iqamah"], "properties": { "adhan": { "$ref": "#/$defs/time" }, "iqamah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, "additional": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "$ref": "#/$defs/congregation" } } }, "dependentSchemas": { "additional": { "description": "Additional congregations only when there is a main one.", "properties": { "iqamah": { "type": "string" } } } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "eveningPrayer": { "type": "object", "required": ["iqamah"], "properties": { "adhan": { "$ref": "#/$defs/lateTime" }, "iqamah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, "additional": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "$ref": "#/$defs/lateCongregation" } } }, "dependentSchemas": { "additional": { "description": "Additional congregations only when there is a main one.", "properties": { "iqamah": { "type": "string" } } } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "congregation": { "type": "object", "required": ["iqamah"], "properties": { "iqamah": { "$ref": "#/$defs/time" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "lateCongregation": { "type": "object", "required": ["iqamah"], "properties": { "iqamah": { "$ref": "#/$defs/lateTime" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "day": { "type": "object", "required": ["date"], "properties": { "date": { "$ref": "#/$defs/date" }, "sunrise": { "$ref": "#/$defs/time" }, "fajr": { "$ref": "#/$defs/prayer" }, "dhuhr": { "$ref": "#/$defs/prayer" }, "asr": { "$ref": "#/$defs/prayer" }, "maghrib": { "$ref": "#/$defs/eveningPrayer" }, "isha": { "$ref": "#/$defs/eveningPrayer" }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "jumuah": { "type": "object", "required": ["khutbah"], "properties": { "date": { "$ref": "#/$defs/date" }, "khutbah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, "iqamah": { "$ref": "#/$defs/time" }, "khateeb": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "language": { "type": "string", "pattern": "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "if": { "properties": { "khutbah": { "type": "null" } } }, "then": { "description": "No Jumu'ah on this date (SPEC 3.6): only date, note and x- fields.", "required": ["date"], "properties": { "date": true, "iqamah": false, "khateeb": false, "language": false, "location": false } }, "patternProperties": { "^x-": {} }, "additionalProperties": false }, "special": { "type": "object", "required": ["date", "name", "times"], "properties": { "date": { "$ref": "#/$defs/date" }, "name": { "type": "string", "$ref": "#/$defs/text", "minLength": 1, "maxLength": 100 }, "times": { "type": "array", "minItems": 1, "maxItems": 10, "items": { "$ref": "#/$defs/lateTime" } }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false } } };
const schema35 = { "description": "RFC 3339, with seconds and with Z or an offset.", "type": "string", "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" };
const pattern4 = new RegExp("^x-", "u");
const pattern10 = new RegExp("^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$", "u");
const schema32 = { "type": "object", "required": ["name", "timezone"], "properties": { "name": { "type": "string", "$ref": "#/$defs/text", "minLength": 1, "maxLength": 200 }, "timezone": { "type": "string", "pattern": "^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$", "maxLength": 64 }, "website": { "description": "An https:// URL with a host and no user name or password. No spaces or the characters that text forbids.", "type": "string", "pattern": "^https://[^/?#@\\\\\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]+([/?#][^\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*)?$", "maxLength": 2048 }, "address": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 }, "latitude": { "type": "number", "minimum": -90, "maximum": 90 }, "longitude": { "type": "number", "minimum": -180, "maximum": 180 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
const schema33 = { "description": "Plain text on one line: no control characters, line breaks or bidirectional formatting characters (SPEC 3.10).", "$comment": "U+2028, U+2029, U+202A to U+202E and U+2066 to U+2069 are in the pattern as the characters themselves, written here as JSON escapes: not every regular expression engine reads \\u escapes (RE2 and PCRE do not). Compile the pattern for Unicode code points, not bytes.", "type": "string", "pattern": "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" };
const pattern6 = new RegExp("^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$", "u");
const pattern7 = new RegExp("^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$", "u");
const pattern8 = new RegExp("^https://[^/?#@\\\\\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]+([/?#][^\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*)?$", "u");
const func1 = ucs2length;
function validate21(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate21.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.name === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "name" }, message: "must have required property '" + "name" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        if (data.timezone === undefined) {
            const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "timezone" }, message: "must have required property '" + "timezone" + "'" };
            if (vErrors === null) {
                vErrors = [err1];
            }
            else {
                vErrors.push(err1);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!(((((((key0 === "name") || (key0 === "timezone")) || (key0 === "website")) || (key0 === "address")) || (key0 === "latitude")) || (key0 === "longitude")) || (pattern4.test(key0)))) {
                const err2 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err2];
                }
                else {
                    vErrors.push(err2);
                }
                errors++;
            }
        }
        if (data.name !== undefined) {
            let data0 = data.name;
            if (typeof data0 === "string") {
                if (!pattern6.test(data0)) {
                    const err3 = { instancePath: instancePath + "/name", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err3];
                    }
                    else {
                        vErrors.push(err3);
                    }
                    errors++;
                }
            }
            else {
                const err4 = { instancePath: instancePath + "/name", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
            if (typeof data0 === "string") {
                if (func1(data0) > 200) {
                    const err5 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err5];
                    }
                    else {
                        vErrors.push(err5);
                    }
                    errors++;
                }
                if (func1(data0) < 1) {
                    const err6 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
        }
        if (data.timezone !== undefined) {
            let data1 = data.timezone;
            if (typeof data1 === "string") {
                if (func1(data1) > 64) {
                    const err8 = { instancePath: instancePath + "/timezone", schemaPath: "#/properties/timezone/maxLength", keyword: "maxLength", params: { limit: 64 }, message: "must NOT have more than 64 characters" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
                if (!pattern7.test(data1)) {
                    const err9 = { instancePath: instancePath + "/timezone", schemaPath: "#/properties/timezone/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$" }, message: "must match pattern \"" + "^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err9];
                    }
                    else {
                        vErrors.push(err9);
                    }
                    errors++;
                }
            }
            else {
                const err10 = { instancePath: instancePath + "/timezone", schemaPath: "#/properties/timezone/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err10];
                }
                else {
                    vErrors.push(err10);
                }
                errors++;
            }
        }
        if (data.website !== undefined) {
            let data2 = data.website;
            if (typeof data2 === "string") {
                if (func1(data2) > 2048) {
                    const err11 = { instancePath: instancePath + "/website", schemaPath: "#/properties/website/maxLength", keyword: "maxLength", params: { limit: 2048 }, message: "must NOT have more than 2048 characters" };
                    if (vErrors === null) {
                        vErrors = [err11];
                    }
                    else {
                        vErrors.push(err11);
                    }
                    errors++;
                }
                if (!pattern8.test(data2)) {
                    const err12 = { instancePath: instancePath + "/website", schemaPath: "#/properties/website/pattern", keyword: "pattern", params: { pattern: "^https://[^/?#@\\\\\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]+([/?#][^\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*)?$" }, message: "must match pattern \"" + "^https://[^/?#@\\\\\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]+([/?#][^\\x00-\\x20\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*)?$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err12];
                    }
                    else {
                        vErrors.push(err12);
                    }
                    errors++;
                }
            }
            else {
                const err13 = { instancePath: instancePath + "/website", schemaPath: "#/properties/website/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err13];
                }
                else {
                    vErrors.push(err13);
                }
                errors++;
            }
        }
        if (data.address !== undefined) {
            let data3 = data.address;
            if (typeof data3 === "string") {
                if (!pattern6.test(data3)) {
                    const err14 = { instancePath: instancePath + "/address", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err14];
                    }
                    else {
                        vErrors.push(err14);
                    }
                    errors++;
                }
            }
            else {
                const err15 = { instancePath: instancePath + "/address", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err15];
                }
                else {
                    vErrors.push(err15);
                }
                errors++;
            }
            if (typeof data3 === "string") {
                if (func1(data3) > 300) {
                    const err16 = { instancePath: instancePath + "/address", schemaPath: "#/properties/address/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err16];
                    }
                    else {
                        vErrors.push(err16);
                    }
                    errors++;
                }
            }
            else {
                const err17 = { instancePath: instancePath + "/address", schemaPath: "#/properties/address/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err17];
                }
                else {
                    vErrors.push(err17);
                }
                errors++;
            }
        }
        if (data.latitude !== undefined) {
            let data4 = data.latitude;
            if ((typeof data4 == "number") && (isFinite(data4))) {
                if (data4 > 90 || isNaN(data4)) {
                    const err18 = { instancePath: instancePath + "/latitude", schemaPath: "#/properties/latitude/maximum", keyword: "maximum", params: { comparison: "<=", limit: 90 }, message: "must be <= 90" };
                    if (vErrors === null) {
                        vErrors = [err18];
                    }
                    else {
                        vErrors.push(err18);
                    }
                    errors++;
                }
                if (data4 < -90 || isNaN(data4)) {
                    const err19 = { instancePath: instancePath + "/latitude", schemaPath: "#/properties/latitude/minimum", keyword: "minimum", params: { comparison: ">=", limit: -90 }, message: "must be >= -90" };
                    if (vErrors === null) {
                        vErrors = [err19];
                    }
                    else {
                        vErrors.push(err19);
                    }
                    errors++;
                }
            }
            else {
                const err20 = { instancePath: instancePath + "/latitude", schemaPath: "#/properties/latitude/type", keyword: "type", params: { type: "number" }, message: "must be number" };
                if (vErrors === null) {
                    vErrors = [err20];
                }
                else {
                    vErrors.push(err20);
                }
                errors++;
            }
        }
        if (data.longitude !== undefined) {
            let data5 = data.longitude;
            if ((typeof data5 == "number") && (isFinite(data5))) {
                if (data5 > 180 || isNaN(data5)) {
                    const err21 = { instancePath: instancePath + "/longitude", schemaPath: "#/properties/longitude/maximum", keyword: "maximum", params: { comparison: "<=", limit: 180 }, message: "must be <= 180" };
                    if (vErrors === null) {
                        vErrors = [err21];
                    }
                    else {
                        vErrors.push(err21);
                    }
                    errors++;
                }
                if (data5 < -180 || isNaN(data5)) {
                    const err22 = { instancePath: instancePath + "/longitude", schemaPath: "#/properties/longitude/minimum", keyword: "minimum", params: { comparison: ">=", limit: -180 }, message: "must be >= -180" };
                    if (vErrors === null) {
                        vErrors = [err22];
                    }
                    else {
                        vErrors.push(err22);
                    }
                    errors++;
                }
            }
            else {
                const err23 = { instancePath: instancePath + "/longitude", schemaPath: "#/properties/longitude/type", keyword: "type", params: { type: "number" }, message: "must be number" };
                if (vErrors === null) {
                    vErrors = [err23];
                }
                else {
                    vErrors.push(err23);
                }
                errors++;
            }
        }
    }
    else {
        const err24 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err24];
        }
        else {
            vErrors.push(err24);
        }
        errors++;
    }
    validate21.errors = vErrors;
    return errors === 0;
}
validate21.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
const schema36 = { "type": "object", "properties": { "method": { "type": "string", "$ref": "#/$defs/text", "maxLength": 50 }, "asr": { "enum": ["standard", "hanafi"] } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
function validate23(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate23.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        for (const key0 in data) {
            if (!(((key0 === "method") || (key0 === "asr")) || (pattern4.test(key0)))) {
                const err0 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err0];
                }
                else {
                    vErrors.push(err0);
                }
                errors++;
            }
        }
        if (data.method !== undefined) {
            let data0 = data.method;
            if (typeof data0 === "string") {
                if (!pattern6.test(data0)) {
                    const err1 = { instancePath: instancePath + "/method", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err1];
                    }
                    else {
                        vErrors.push(err1);
                    }
                    errors++;
                }
            }
            else {
                const err2 = { instancePath: instancePath + "/method", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err2];
                }
                else {
                    vErrors.push(err2);
                }
                errors++;
            }
            if (typeof data0 === "string") {
                if (func1(data0) > 50) {
                    const err3 = { instancePath: instancePath + "/method", schemaPath: "#/properties/method/maxLength", keyword: "maxLength", params: { limit: 50 }, message: "must NOT have more than 50 characters" };
                    if (vErrors === null) {
                        vErrors = [err3];
                    }
                    else {
                        vErrors.push(err3);
                    }
                    errors++;
                }
            }
            else {
                const err4 = { instancePath: instancePath + "/method", schemaPath: "#/properties/method/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
        }
        if (data.asr !== undefined) {
            let data1 = data.asr;
            if (!((data1 === "standard") || (data1 === "hanafi"))) {
                const err5 = { instancePath: instancePath + "/asr", schemaPath: "#/properties/asr/enum", keyword: "enum", params: { allowedValues: schema36.properties.asr.enum }, message: "must be equal to one of the allowed values" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
        }
    }
    else {
        const err6 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err6];
        }
        else {
            vErrors.push(err6);
        }
        errors++;
    }
    validate23.errors = vErrors;
    return errors === 0;
}
validate23.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
const schema38 = { "type": "object", "required": ["date"], "properties": { "date": { "$ref": "#/$defs/date" }, "sunrise": { "$ref": "#/$defs/time" }, "fajr": { "$ref": "#/$defs/prayer" }, "dhuhr": { "$ref": "#/$defs/prayer" }, "asr": { "$ref": "#/$defs/prayer" }, "maghrib": { "$ref": "#/$defs/eveningPrayer" }, "isha": { "$ref": "#/$defs/eveningPrayer" }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
const schema39 = { "type": "string", "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" };
const schema40 = { "type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" };
const pattern14 = new RegExp("^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$", "u");
const pattern15 = new RegExp("^([01][0-9]|2[0-3]):[0-5][0-9]$", "u");
const schema41 = { "type": "object", "required": ["iqamah"], "properties": { "adhan": { "$ref": "#/$defs/time" }, "iqamah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, "additional": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "$ref": "#/$defs/congregation" } } }, "dependentSchemas": { "additional": { "description": "Additional congregations only when there is a main one.", "properties": { "iqamah": { "type": "string" } } } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
const schema43 = { "type": "object", "required": ["iqamah"], "properties": { "iqamah": { "$ref": "#/$defs/time" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
function validate27(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate27.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.iqamah === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "iqamah" }, message: "must have required property '" + "iqamah" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((key0 === "iqamah") || (key0 === "location")) || (key0 === "note")) || (pattern4.test(key0)))) {
                const err1 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
        }
        if (data.iqamah !== undefined) {
            let data0 = data.iqamah;
            if (typeof data0 === "string") {
                if (!pattern15.test(data0)) {
                    const err2 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/time/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err2];
                    }
                    else {
                        vErrors.push(err2);
                    }
                    errors++;
                }
            }
            else {
                const err3 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/time/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.location !== undefined) {
            let data1 = data.location;
            if (typeof data1 === "string") {
                if (!pattern6.test(data1)) {
                    const err4 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err4];
                    }
                    else {
                        vErrors.push(err4);
                    }
                    errors++;
                }
            }
            else {
                const err5 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
            if (typeof data1 === "string") {
                if (func1(data1) > 200) {
                    const err6 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
        }
        if (data.note !== undefined) {
            let data2 = data.note;
            if (typeof data2 === "string") {
                if (!pattern6.test(data2)) {
                    const err8 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
            }
            else {
                const err9 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err9];
                }
                else {
                    vErrors.push(err9);
                }
                errors++;
            }
            if (typeof data2 === "string") {
                if (func1(data2) > 300) {
                    const err10 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err10];
                    }
                    else {
                        vErrors.push(err10);
                    }
                    errors++;
                }
            }
            else {
                const err11 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err11];
                }
                else {
                    vErrors.push(err11);
                }
                errors++;
            }
        }
    }
    else {
        const err12 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err12];
        }
        else {
            vErrors.push(err12);
        }
        errors++;
    }
    validate27.errors = vErrors;
    return errors === 0;
}
validate27.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
function validate26(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate26.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.iqamah === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "iqamah" }, message: "must have required property '" + "iqamah" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((key0 === "adhan") || (key0 === "iqamah")) || (key0 === "additional")) || (pattern4.test(key0)))) {
                const err1 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
        }
        if (data.adhan !== undefined) {
            let data0 = data.adhan;
            if (typeof data0 === "string") {
                if (!pattern15.test(data0)) {
                    const err2 = { instancePath: instancePath + "/adhan", schemaPath: "#/$defs/time/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err2];
                    }
                    else {
                        vErrors.push(err2);
                    }
                    errors++;
                }
            }
            else {
                const err3 = { instancePath: instancePath + "/adhan", schemaPath: "#/$defs/time/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.iqamah !== undefined) {
            let data1 = data.iqamah;
            if ((typeof data1 !== "string") && (data1 !== null)) {
                const err4 = { instancePath: instancePath + "/iqamah", schemaPath: "#/properties/iqamah/type", keyword: "type", params: { type: schema41.properties.iqamah.type }, message: "must be string,null" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
            if (typeof data1 === "string") {
                if (!pattern15.test(data1)) {
                    const err5 = { instancePath: instancePath + "/iqamah", schemaPath: "#/properties/iqamah/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err5];
                    }
                    else {
                        vErrors.push(err5);
                    }
                    errors++;
                }
            }
        }
        if (data.additional !== undefined) {
            let data2 = data.additional;
            if (Array.isArray(data2)) {
                if (data2.length > 5) {
                    const err6 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/maxItems", keyword: "maxItems", params: { limit: 5 }, message: "must NOT have more than 5 items" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
                if (data2.length < 1) {
                    const err7 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
                    if (vErrors === null) {
                        vErrors = [err7];
                    }
                    else {
                        vErrors.push(err7);
                    }
                    errors++;
                }
                const len0 = data2.length;
                for (let i0 = 0; i0 < len0; i0++) {
                    if (!(validate27(data2[i0], { instancePath: instancePath + "/additional/" + i0, parentData: data2, parentDataProperty: i0, rootData, dynamicAnchors }))) {
                        if (vErrors === null)
                            vErrors = validate27.errors;
                        else
                            for (const e of validate27.errors)
                                vErrors.push(e);
                        errors = vErrors.length;
                    }
                }
            }
            else {
                const err8 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err8];
                }
                else {
                    vErrors.push(err8);
                }
                errors++;
            }
        }
        if (data.additional !== undefined) {
            if (data && typeof data == "object" && !Array.isArray(data)) {
                if (data.iqamah !== undefined) {
                    if (typeof data.iqamah !== "string") {
                        const err9 = { instancePath: instancePath + "/iqamah", schemaPath: "#/dependentSchemas/additional/properties/iqamah/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                        if (vErrors === null) {
                            vErrors = [err9];
                        }
                        else {
                            vErrors.push(err9);
                        }
                        errors++;
                    }
                }
            }
        }
    }
    else {
        const err10 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err10];
        }
        else {
            vErrors.push(err10);
        }
        errors++;
    }
    validate26.errors = vErrors;
    return errors === 0;
}
validate26.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
const schema47 = { "type": "object", "required": ["iqamah"], "properties": { "adhan": { "$ref": "#/$defs/lateTime" }, "iqamah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, "additional": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "$ref": "#/$defs/lateCongregation" } } }, "dependentSchemas": { "additional": { "description": "Additional congregations only when there is a main one.", "properties": { "iqamah": { "type": "string" } } } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
const schema48 = { "description": "A time that may be after midnight: HH 24 to 29 is (HH-24):MM on the next date (SPEC 3.4).", "type": "string", "pattern": "^([01][0-9]|2[0-9]):[0-5][0-9]$" };
const pattern24 = new RegExp("^([01][0-9]|2[0-9]):[0-5][0-9]$", "u");
const schema49 = { "type": "object", "required": ["iqamah"], "properties": { "iqamah": { "$ref": "#/$defs/lateTime" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
function validate33(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate33.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.iqamah === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "iqamah" }, message: "must have required property '" + "iqamah" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((key0 === "iqamah") || (key0 === "location")) || (key0 === "note")) || (pattern4.test(key0)))) {
                const err1 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
        }
        if (data.iqamah !== undefined) {
            let data0 = data.iqamah;
            if (typeof data0 === "string") {
                if (!pattern24.test(data0)) {
                    const err2 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/lateTime/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-9]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err2];
                    }
                    else {
                        vErrors.push(err2);
                    }
                    errors++;
                }
            }
            else {
                const err3 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/lateTime/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.location !== undefined) {
            let data1 = data.location;
            if (typeof data1 === "string") {
                if (!pattern6.test(data1)) {
                    const err4 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err4];
                    }
                    else {
                        vErrors.push(err4);
                    }
                    errors++;
                }
            }
            else {
                const err5 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
            if (typeof data1 === "string") {
                if (func1(data1) > 200) {
                    const err6 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
        }
        if (data.note !== undefined) {
            let data2 = data.note;
            if (typeof data2 === "string") {
                if (!pattern6.test(data2)) {
                    const err8 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
            }
            else {
                const err9 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err9];
                }
                else {
                    vErrors.push(err9);
                }
                errors++;
            }
            if (typeof data2 === "string") {
                if (func1(data2) > 300) {
                    const err10 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err10];
                    }
                    else {
                        vErrors.push(err10);
                    }
                    errors++;
                }
            }
            else {
                const err11 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err11];
                }
                else {
                    vErrors.push(err11);
                }
                errors++;
            }
        }
    }
    else {
        const err12 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err12];
        }
        else {
            vErrors.push(err12);
        }
        errors++;
    }
    validate33.errors = vErrors;
    return errors === 0;
}
validate33.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
function validate32(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate32.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.iqamah === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "iqamah" }, message: "must have required property '" + "iqamah" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((key0 === "adhan") || (key0 === "iqamah")) || (key0 === "additional")) || (pattern4.test(key0)))) {
                const err1 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
        }
        if (data.adhan !== undefined) {
            let data0 = data.adhan;
            if (typeof data0 === "string") {
                if (!pattern24.test(data0)) {
                    const err2 = { instancePath: instancePath + "/adhan", schemaPath: "#/$defs/lateTime/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-9]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err2];
                    }
                    else {
                        vErrors.push(err2);
                    }
                    errors++;
                }
            }
            else {
                const err3 = { instancePath: instancePath + "/adhan", schemaPath: "#/$defs/lateTime/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.iqamah !== undefined) {
            let data1 = data.iqamah;
            if ((typeof data1 !== "string") && (data1 !== null)) {
                const err4 = { instancePath: instancePath + "/iqamah", schemaPath: "#/properties/iqamah/type", keyword: "type", params: { type: schema47.properties.iqamah.type }, message: "must be string,null" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
            if (typeof data1 === "string") {
                if (!pattern24.test(data1)) {
                    const err5 = { instancePath: instancePath + "/iqamah", schemaPath: "#/properties/iqamah/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-9]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err5];
                    }
                    else {
                        vErrors.push(err5);
                    }
                    errors++;
                }
            }
        }
        if (data.additional !== undefined) {
            let data2 = data.additional;
            if (Array.isArray(data2)) {
                if (data2.length > 5) {
                    const err6 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/maxItems", keyword: "maxItems", params: { limit: 5 }, message: "must NOT have more than 5 items" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
                if (data2.length < 1) {
                    const err7 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
                    if (vErrors === null) {
                        vErrors = [err7];
                    }
                    else {
                        vErrors.push(err7);
                    }
                    errors++;
                }
                const len0 = data2.length;
                for (let i0 = 0; i0 < len0; i0++) {
                    if (!(validate33(data2[i0], { instancePath: instancePath + "/additional/" + i0, parentData: data2, parentDataProperty: i0, rootData, dynamicAnchors }))) {
                        if (vErrors === null)
                            vErrors = validate33.errors;
                        else
                            for (const e of validate33.errors)
                                vErrors.push(e);
                        errors = vErrors.length;
                    }
                }
            }
            else {
                const err8 = { instancePath: instancePath + "/additional", schemaPath: "#/properties/additional/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err8];
                }
                else {
                    vErrors.push(err8);
                }
                errors++;
            }
        }
        if (data.additional !== undefined) {
            if (data && typeof data == "object" && !Array.isArray(data)) {
                if (data.iqamah !== undefined) {
                    if (typeof data.iqamah !== "string") {
                        const err9 = { instancePath: instancePath + "/iqamah", schemaPath: "#/dependentSchemas/additional/properties/iqamah/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                        if (vErrors === null) {
                            vErrors = [err9];
                        }
                        else {
                            vErrors.push(err9);
                        }
                        errors++;
                    }
                }
            }
        }
    }
    else {
        const err10 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err10];
        }
        else {
            vErrors.push(err10);
        }
        errors++;
    }
    validate32.errors = vErrors;
    return errors === 0;
}
validate32.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
function validate25(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate25.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.date === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "date" }, message: "must have required property '" + "date" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!(((((((((key0 === "date") || (key0 === "sunrise")) || (key0 === "fajr")) || (key0 === "dhuhr")) || (key0 === "asr")) || (key0 === "maghrib")) || (key0 === "isha")) || (key0 === "note")) || (pattern4.test(key0)))) {
                const err1 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
        }
        if (data.date !== undefined) {
            let data0 = data.date;
            if (typeof data0 === "string") {
                if (!pattern14.test(data0)) {
                    const err2 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/pattern", keyword: "pattern", params: { pattern: "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" }, message: "must match pattern \"" + "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err2];
                    }
                    else {
                        vErrors.push(err2);
                    }
                    errors++;
                }
            }
            else {
                const err3 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.sunrise !== undefined) {
            let data1 = data.sunrise;
            if (typeof data1 === "string") {
                if (!pattern15.test(data1)) {
                    const err4 = { instancePath: instancePath + "/sunrise", schemaPath: "#/$defs/time/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err4];
                    }
                    else {
                        vErrors.push(err4);
                    }
                    errors++;
                }
            }
            else {
                const err5 = { instancePath: instancePath + "/sunrise", schemaPath: "#/$defs/time/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
        }
        if (data.fajr !== undefined) {
            if (!(validate26(data.fajr, { instancePath: instancePath + "/fajr", parentData: data, parentDataProperty: "fajr", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate26.errors;
                else
                    for (const e of validate26.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.dhuhr !== undefined) {
            if (!(validate26(data.dhuhr, { instancePath: instancePath + "/dhuhr", parentData: data, parentDataProperty: "dhuhr", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate26.errors;
                else
                    for (const e of validate26.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.asr !== undefined) {
            if (!(validate26(data.asr, { instancePath: instancePath + "/asr", parentData: data, parentDataProperty: "asr", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate26.errors;
                else
                    for (const e of validate26.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.maghrib !== undefined) {
            if (!(validate32(data.maghrib, { instancePath: instancePath + "/maghrib", parentData: data, parentDataProperty: "maghrib", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate32.errors;
                else
                    for (const e of validate32.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.isha !== undefined) {
            if (!(validate32(data.isha, { instancePath: instancePath + "/isha", parentData: data, parentDataProperty: "isha", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate32.errors;
                else
                    for (const e of validate32.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.note !== undefined) {
            let data7 = data.note;
            if (typeof data7 === "string") {
                if (!pattern6.test(data7)) {
                    const err6 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
            if (typeof data7 === "string") {
                if (func1(data7) > 300) {
                    const err8 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
            }
            else {
                const err9 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err9];
                }
                else {
                    vErrors.push(err9);
                }
                errors++;
            }
        }
    }
    else {
        const err10 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err10];
        }
        else {
            vErrors.push(err10);
        }
        errors++;
    }
    validate25.errors = vErrors;
    return errors === 0;
}
validate25.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
const schema54 = { "type": "object", "required": ["khutbah"], "properties": { "date": { "$ref": "#/$defs/date" }, "khutbah": { "type": ["string", "null"], "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, "iqamah": { "$ref": "#/$defs/time" }, "khateeb": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "language": { "type": "string", "pattern": "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$" }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "if": { "properties": { "khutbah": { "type": "null" } } }, "then": { "description": "No Jumu'ah on this date (SPEC 3.6): only date, note and x- fields.", "required": ["date"], "properties": { "date": true, "iqamah": false, "khateeb": false, "language": false, "location": false } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
const pattern36 = new RegExp("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$", "u");
function validate38(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate38.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    const _errs1 = errors;
    let valid0 = true;
    const _errs2 = errors;
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.khutbah !== undefined) {
            if (data.khutbah !== null) {
                const err0 = {};
                if (vErrors === null) {
                    vErrors = [err0];
                }
                else {
                    vErrors.push(err0);
                }
                errors++;
            }
        }
    }
    var _valid0 = _errs2 === errors;
    errors = _errs1;
    if (vErrors !== null) {
        if (_errs1) {
            vErrors.length = _errs1;
        }
        else {
            vErrors = null;
        }
    }
    if (_valid0) {
        const _errs5 = errors;
        if (data && typeof data == "object" && !Array.isArray(data)) {
            if (data.date === undefined) {
                const err1 = { instancePath, schemaPath: "#/then/required", keyword: "required", params: { missingProperty: "date" }, message: "must have required property '" + "date" + "'" };
                if (vErrors === null) {
                    vErrors = [err1];
                }
                else {
                    vErrors.push(err1);
                }
                errors++;
            }
            if (data.iqamah !== undefined) {
                const err2 = { instancePath: instancePath + "/iqamah", schemaPath: "#/then/properties/iqamah/false schema", keyword: "false schema", params: {}, message: "boolean schema is false" };
                if (vErrors === null) {
                    vErrors = [err2];
                }
                else {
                    vErrors.push(err2);
                }
                errors++;
            }
            if (data.khateeb !== undefined) {
                const err3 = { instancePath: instancePath + "/khateeb", schemaPath: "#/then/properties/khateeb/false schema", keyword: "false schema", params: {}, message: "boolean schema is false" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
            if (data.language !== undefined) {
                const err4 = { instancePath: instancePath + "/language", schemaPath: "#/then/properties/language/false schema", keyword: "false schema", params: {}, message: "boolean schema is false" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
            if (data.location !== undefined) {
                const err5 = { instancePath: instancePath + "/location", schemaPath: "#/then/properties/location/false schema", keyword: "false schema", params: {}, message: "boolean schema is false" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
        }
        var _valid0 = _errs5 === errors;
        valid0 = _valid0;
        if (valid0) {
            var props0 = {};
            props0.date = true;
            props0.iqamah = true;
            props0.khateeb = true;
            props0.language = true;
            props0.location = true;
            props0.khutbah = true;
        }
    }
    if (!valid0) {
        const err6 = { instancePath, schemaPath: "#/if", keyword: "if", params: { failingKeyword: "then" }, message: "must match \"then\" schema" };
        if (vErrors === null) {
            vErrors = [err6];
        }
        else {
            vErrors.push(err6);
        }
        errors++;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.khutbah === undefined) {
            const err7 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "khutbah" }, message: "must have required property '" + "khutbah" + "'" };
            if (vErrors === null) {
                vErrors = [err7];
            }
            else {
                vErrors.push(err7);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((((((key0 === "date") || (key0 === "khutbah")) || (key0 === "iqamah")) || (key0 === "khateeb")) || (key0 === "language")) || (key0 === "location")) || (key0 === "note")) || (pattern4.test(key0)))) {
                const err8 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err8];
                }
                else {
                    vErrors.push(err8);
                }
                errors++;
            }
        }
        if (data.date !== undefined) {
            let data5 = data.date;
            if (typeof data5 === "string") {
                if (!pattern14.test(data5)) {
                    const err9 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/pattern", keyword: "pattern", params: { pattern: "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" }, message: "must match pattern \"" + "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err9];
                    }
                    else {
                        vErrors.push(err9);
                    }
                    errors++;
                }
            }
            else {
                const err10 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err10];
                }
                else {
                    vErrors.push(err10);
                }
                errors++;
            }
        }
        if (data.khutbah !== undefined) {
            let data6 = data.khutbah;
            if ((typeof data6 !== "string") && (data6 !== null)) {
                const err11 = { instancePath: instancePath + "/khutbah", schemaPath: "#/properties/khutbah/type", keyword: "type", params: { type: schema54.properties.khutbah.type }, message: "must be string,null" };
                if (vErrors === null) {
                    vErrors = [err11];
                }
                else {
                    vErrors.push(err11);
                }
                errors++;
            }
            if (typeof data6 === "string") {
                if (!pattern15.test(data6)) {
                    const err12 = { instancePath: instancePath + "/khutbah", schemaPath: "#/properties/khutbah/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err12];
                    }
                    else {
                        vErrors.push(err12);
                    }
                    errors++;
                }
            }
        }
        if (data.iqamah !== undefined) {
            let data7 = data.iqamah;
            if (typeof data7 === "string") {
                if (!pattern15.test(data7)) {
                    const err13 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/time/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-3]):[0-5][0-9]$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err13];
                    }
                    else {
                        vErrors.push(err13);
                    }
                    errors++;
                }
            }
            else {
                const err14 = { instancePath: instancePath + "/iqamah", schemaPath: "#/$defs/time/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err14];
                }
                else {
                    vErrors.push(err14);
                }
                errors++;
            }
        }
        if (data.khateeb !== undefined) {
            let data8 = data.khateeb;
            if (typeof data8 === "string") {
                if (!pattern6.test(data8)) {
                    const err15 = { instancePath: instancePath + "/khateeb", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err15];
                    }
                    else {
                        vErrors.push(err15);
                    }
                    errors++;
                }
            }
            else {
                const err16 = { instancePath: instancePath + "/khateeb", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err16];
                }
                else {
                    vErrors.push(err16);
                }
                errors++;
            }
            if (typeof data8 === "string") {
                if (func1(data8) > 200) {
                    const err17 = { instancePath: instancePath + "/khateeb", schemaPath: "#/properties/khateeb/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err17];
                    }
                    else {
                        vErrors.push(err17);
                    }
                    errors++;
                }
            }
            else {
                const err18 = { instancePath: instancePath + "/khateeb", schemaPath: "#/properties/khateeb/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err18];
                }
                else {
                    vErrors.push(err18);
                }
                errors++;
            }
        }
        if (data.language !== undefined) {
            let data9 = data.language;
            if (typeof data9 === "string") {
                if (!pattern36.test(data9)) {
                    const err19 = { instancePath: instancePath + "/language", schemaPath: "#/properties/language/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$" }, message: "must match pattern \"" + "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err19];
                    }
                    else {
                        vErrors.push(err19);
                    }
                    errors++;
                }
            }
            else {
                const err20 = { instancePath: instancePath + "/language", schemaPath: "#/properties/language/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err20];
                }
                else {
                    vErrors.push(err20);
                }
                errors++;
            }
        }
        if (data.location !== undefined) {
            let data10 = data.location;
            if (typeof data10 === "string") {
                if (!pattern6.test(data10)) {
                    const err21 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err21];
                    }
                    else {
                        vErrors.push(err21);
                    }
                    errors++;
                }
            }
            else {
                const err22 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err22];
                }
                else {
                    vErrors.push(err22);
                }
                errors++;
            }
            if (typeof data10 === "string") {
                if (func1(data10) > 200) {
                    const err23 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err23];
                    }
                    else {
                        vErrors.push(err23);
                    }
                    errors++;
                }
            }
            else {
                const err24 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err24];
                }
                else {
                    vErrors.push(err24);
                }
                errors++;
            }
        }
        if (data.note !== undefined) {
            let data11 = data.note;
            if (typeof data11 === "string") {
                if (!pattern6.test(data11)) {
                    const err25 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err25];
                    }
                    else {
                        vErrors.push(err25);
                    }
                    errors++;
                }
            }
            else {
                const err26 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err26];
                }
                else {
                    vErrors.push(err26);
                }
                errors++;
            }
            if (typeof data11 === "string") {
                if (func1(data11) > 300) {
                    const err27 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err27];
                    }
                    else {
                        vErrors.push(err27);
                    }
                    errors++;
                }
            }
            else {
                const err28 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err28];
                }
                else {
                    vErrors.push(err28);
                }
                errors++;
            }
        }
    }
    else {
        const err29 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err29];
        }
        else {
            vErrors.push(err29);
        }
        errors++;
    }
    validate38.errors = vErrors;
    return errors === 0;
}
validate38.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
const schema60 = { "type": "object", "required": ["date", "name", "times"], "properties": { "date": { "$ref": "#/$defs/date" }, "name": { "type": "string", "$ref": "#/$defs/text", "minLength": 1, "maxLength": 100 }, "times": { "type": "array", "minItems": 1, "maxItems": 10, "items": { "$ref": "#/$defs/lateTime" } }, "location": { "type": "string", "$ref": "#/$defs/text", "maxLength": 200 }, "note": { "type": "string", "$ref": "#/$defs/text", "maxLength": 300 } }, "patternProperties": { "^x-": {} }, "additionalProperties": false };
function validate40(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate40.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.date === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "date" }, message: "must have required property '" + "date" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        if (data.name === undefined) {
            const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "name" }, message: "must have required property '" + "name" + "'" };
            if (vErrors === null) {
                vErrors = [err1];
            }
            else {
                vErrors.push(err1);
            }
            errors++;
        }
        if (data.times === undefined) {
            const err2 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "times" }, message: "must have required property '" + "times" + "'" };
            if (vErrors === null) {
                vErrors = [err2];
            }
            else {
                vErrors.push(err2);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((((key0 === "date") || (key0 === "name")) || (key0 === "times")) || (key0 === "location")) || (key0 === "note")) || (pattern4.test(key0)))) {
                const err3 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err3];
                }
                else {
                    vErrors.push(err3);
                }
                errors++;
            }
        }
        if (data.date !== undefined) {
            let data0 = data.date;
            if (typeof data0 === "string") {
                if (!pattern14.test(data0)) {
                    const err4 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/pattern", keyword: "pattern", params: { pattern: "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" }, message: "must match pattern \"" + "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err4];
                    }
                    else {
                        vErrors.push(err4);
                    }
                    errors++;
                }
            }
            else {
                const err5 = { instancePath: instancePath + "/date", schemaPath: "#/$defs/date/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
        }
        if (data.name !== undefined) {
            let data1 = data.name;
            if (typeof data1 === "string") {
                if (!pattern6.test(data1)) {
                    const err6 = { instancePath: instancePath + "/name", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/name", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
            if (typeof data1 === "string") {
                if (func1(data1) > 100) {
                    const err8 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/maxLength", keyword: "maxLength", params: { limit: 100 }, message: "must NOT have more than 100 characters" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
                if (func1(data1) < 1) {
                    const err9 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/minLength", keyword: "minLength", params: { limit: 1 }, message: "must NOT have fewer than 1 characters" };
                    if (vErrors === null) {
                        vErrors = [err9];
                    }
                    else {
                        vErrors.push(err9);
                    }
                    errors++;
                }
            }
            else {
                const err10 = { instancePath: instancePath + "/name", schemaPath: "#/properties/name/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err10];
                }
                else {
                    vErrors.push(err10);
                }
                errors++;
            }
        }
        if (data.times !== undefined) {
            let data2 = data.times;
            if (Array.isArray(data2)) {
                if (data2.length > 10) {
                    const err11 = { instancePath: instancePath + "/times", schemaPath: "#/properties/times/maxItems", keyword: "maxItems", params: { limit: 10 }, message: "must NOT have more than 10 items" };
                    if (vErrors === null) {
                        vErrors = [err11];
                    }
                    else {
                        vErrors.push(err11);
                    }
                    errors++;
                }
                if (data2.length < 1) {
                    const err12 = { instancePath: instancePath + "/times", schemaPath: "#/properties/times/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
                    if (vErrors === null) {
                        vErrors = [err12];
                    }
                    else {
                        vErrors.push(err12);
                    }
                    errors++;
                }
                const len0 = data2.length;
                for (let i0 = 0; i0 < len0; i0++) {
                    let data3 = data2[i0];
                    if (typeof data3 === "string") {
                        if (!pattern24.test(data3)) {
                            const err13 = { instancePath: instancePath + "/times/" + i0, schemaPath: "#/$defs/lateTime/pattern", keyword: "pattern", params: { pattern: "^([01][0-9]|2[0-9]):[0-5][0-9]$" }, message: "must match pattern \"" + "^([01][0-9]|2[0-9]):[0-5][0-9]$" + "\"" };
                            if (vErrors === null) {
                                vErrors = [err13];
                            }
                            else {
                                vErrors.push(err13);
                            }
                            errors++;
                        }
                    }
                    else {
                        const err14 = { instancePath: instancePath + "/times/" + i0, schemaPath: "#/$defs/lateTime/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                        if (vErrors === null) {
                            vErrors = [err14];
                        }
                        else {
                            vErrors.push(err14);
                        }
                        errors++;
                    }
                }
            }
            else {
                const err15 = { instancePath: instancePath + "/times", schemaPath: "#/properties/times/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err15];
                }
                else {
                    vErrors.push(err15);
                }
                errors++;
            }
        }
        if (data.location !== undefined) {
            let data4 = data.location;
            if (typeof data4 === "string") {
                if (!pattern6.test(data4)) {
                    const err16 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err16];
                    }
                    else {
                        vErrors.push(err16);
                    }
                    errors++;
                }
            }
            else {
                const err17 = { instancePath: instancePath + "/location", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err17];
                }
                else {
                    vErrors.push(err17);
                }
                errors++;
            }
            if (typeof data4 === "string") {
                if (func1(data4) > 200) {
                    const err18 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/maxLength", keyword: "maxLength", params: { limit: 200 }, message: "must NOT have more than 200 characters" };
                    if (vErrors === null) {
                        vErrors = [err18];
                    }
                    else {
                        vErrors.push(err18);
                    }
                    errors++;
                }
            }
            else {
                const err19 = { instancePath: instancePath + "/location", schemaPath: "#/properties/location/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err19];
                }
                else {
                    vErrors.push(err19);
                }
                errors++;
            }
        }
        if (data.note !== undefined) {
            let data5 = data.note;
            if (typeof data5 === "string") {
                if (!pattern6.test(data5)) {
                    const err20 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/pattern", keyword: "pattern", params: { pattern: "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" }, message: "must match pattern \"" + "^[^\\x00-\\x1f\\x7f-\\x9f\u2028\u2029‪-‮⁦-⁩]*$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err20];
                    }
                    else {
                        vErrors.push(err20);
                    }
                    errors++;
                }
            }
            else {
                const err21 = { instancePath: instancePath + "/note", schemaPath: "#/$defs/text/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err21];
                }
                else {
                    vErrors.push(err21);
                }
                errors++;
            }
            if (typeof data5 === "string") {
                if (func1(data5) > 300) {
                    const err22 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/maxLength", keyword: "maxLength", params: { limit: 300 }, message: "must NOT have more than 300 characters" };
                    if (vErrors === null) {
                        vErrors = [err22];
                    }
                    else {
                        vErrors.push(err22);
                    }
                    errors++;
                }
            }
            else {
                const err23 = { instancePath: instancePath + "/note", schemaPath: "#/properties/note/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err23];
                }
                else {
                    vErrors.push(err23);
                }
                errors++;
            }
        }
    }
    else {
        const err24 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err24];
        }
        else {
            vErrors.push(err24);
        }
        errors++;
    }
    validate40.errors = vErrors;
    return errors === 0;
}
validate40.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
function validate20(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
    /*# sourceURL="https://openiqamah.org/draft/0.3.json" */ ;
    let vErrors = null;
    let errors = 0;
    const evaluated0 = validate20.evaluated;
    if (evaluated0.dynamicProps) {
        evaluated0.props = undefined;
    }
    if (evaluated0.dynamicItems) {
        evaluated0.items = undefined;
    }
    if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.openiqamah === undefined) {
            const err0 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "openiqamah" }, message: "must have required property '" + "openiqamah" + "'" };
            if (vErrors === null) {
                vErrors = [err0];
            }
            else {
                vErrors.push(err0);
            }
            errors++;
        }
        if (data.masjid === undefined) {
            const err1 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "masjid" }, message: "must have required property '" + "masjid" + "'" };
            if (vErrors === null) {
                vErrors = [err1];
            }
            else {
                vErrors.push(err1);
            }
            errors++;
        }
        if (data.updatedAt === undefined) {
            const err2 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "updatedAt" }, message: "must have required property '" + "updatedAt" + "'" };
            if (vErrors === null) {
                vErrors = [err2];
            }
            else {
                vErrors.push(err2);
            }
            errors++;
        }
        if (data.days === undefined) {
            const err3 = { instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: "days" }, message: "must have required property '" + "days" + "'" };
            if (vErrors === null) {
                vErrors = [err3];
            }
            else {
                vErrors.push(err3);
            }
            errors++;
        }
        for (const key0 in data) {
            if (!((((((((key0 === "openiqamah") || (key0 === "masjid")) || (key0 === "updatedAt")) || (key0 === "calculation")) || (key0 === "days")) || (key0 === "jumuah")) || (key0 === "special")) || (pattern4.test(key0)))) {
                const err4 = { instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 }, message: "must NOT have additional properties" };
                if (vErrors === null) {
                    vErrors = [err4];
                }
                else {
                    vErrors.push(err4);
                }
                errors++;
            }
        }
        if (data.openiqamah !== undefined) {
            if ("0.3" !== data.openiqamah) {
                const err5 = { instancePath: instancePath + "/openiqamah", schemaPath: "#/properties/openiqamah/const", keyword: "const", params: { allowedValue: "0.3" }, message: "must be equal to constant" };
                if (vErrors === null) {
                    vErrors = [err5];
                }
                else {
                    vErrors.push(err5);
                }
                errors++;
            }
        }
        if (data.masjid !== undefined) {
            if (!(validate21(data.masjid, { instancePath: instancePath + "/masjid", parentData: data, parentDataProperty: "masjid", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate21.errors;
                else
                    for (const e of validate21.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.updatedAt !== undefined) {
            let data2 = data.updatedAt;
            if (typeof data2 === "string") {
                if (!pattern10.test(data2)) {
                    const err6 = { instancePath: instancePath + "/updatedAt", schemaPath: "#/$defs/dateTime/pattern", keyword: "pattern", params: { pattern: "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" }, message: "must match pattern \"" + "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" + "\"" };
                    if (vErrors === null) {
                        vErrors = [err6];
                    }
                    else {
                        vErrors.push(err6);
                    }
                    errors++;
                }
            }
            else {
                const err7 = { instancePath: instancePath + "/updatedAt", schemaPath: "#/$defs/dateTime/type", keyword: "type", params: { type: "string" }, message: "must be string" };
                if (vErrors === null) {
                    vErrors = [err7];
                }
                else {
                    vErrors.push(err7);
                }
                errors++;
            }
        }
        if (data.calculation !== undefined) {
            if (!(validate23(data.calculation, { instancePath: instancePath + "/calculation", parentData: data, parentDataProperty: "calculation", rootData, dynamicAnchors }))) {
                if (vErrors === null)
                    vErrors = validate23.errors;
                else
                    for (const e of validate23.errors)
                        vErrors.push(e);
                errors = vErrors.length;
            }
        }
        if (data.days !== undefined) {
            let data4 = data.days;
            if (Array.isArray(data4)) {
                if (data4.length > 400) {
                    const err8 = { instancePath: instancePath + "/days", schemaPath: "#/properties/days/maxItems", keyword: "maxItems", params: { limit: 400 }, message: "must NOT have more than 400 items" };
                    if (vErrors === null) {
                        vErrors = [err8];
                    }
                    else {
                        vErrors.push(err8);
                    }
                    errors++;
                }
                if (data4.length < 1) {
                    const err9 = { instancePath: instancePath + "/days", schemaPath: "#/properties/days/minItems", keyword: "minItems", params: { limit: 1 }, message: "must NOT have fewer than 1 items" };
                    if (vErrors === null) {
                        vErrors = [err9];
                    }
                    else {
                        vErrors.push(err9);
                    }
                    errors++;
                }
                const len0 = data4.length;
                for (let i0 = 0; i0 < len0; i0++) {
                    if (!(validate25(data4[i0], { instancePath: instancePath + "/days/" + i0, parentData: data4, parentDataProperty: i0, rootData, dynamicAnchors }))) {
                        if (vErrors === null)
                            vErrors = validate25.errors;
                        else
                            for (const e of validate25.errors)
                                vErrors.push(e);
                        errors = vErrors.length;
                    }
                }
            }
            else {
                const err10 = { instancePath: instancePath + "/days", schemaPath: "#/properties/days/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err10];
                }
                else {
                    vErrors.push(err10);
                }
                errors++;
            }
        }
        if (data.jumuah !== undefined) {
            let data6 = data.jumuah;
            if (Array.isArray(data6)) {
                if (data6.length > 200) {
                    const err11 = { instancePath: instancePath + "/jumuah", schemaPath: "#/properties/jumuah/maxItems", keyword: "maxItems", params: { limit: 200 }, message: "must NOT have more than 200 items" };
                    if (vErrors === null) {
                        vErrors = [err11];
                    }
                    else {
                        vErrors.push(err11);
                    }
                    errors++;
                }
                const len1 = data6.length;
                for (let i1 = 0; i1 < len1; i1++) {
                    if (!(validate38(data6[i1], { instancePath: instancePath + "/jumuah/" + i1, parentData: data6, parentDataProperty: i1, rootData, dynamicAnchors }))) {
                        if (vErrors === null)
                            vErrors = validate38.errors;
                        else
                            for (const e of validate38.errors)
                                vErrors.push(e);
                        errors = vErrors.length;
                    }
                }
            }
            else {
                const err12 = { instancePath: instancePath + "/jumuah", schemaPath: "#/properties/jumuah/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err12];
                }
                else {
                    vErrors.push(err12);
                }
                errors++;
            }
        }
        if (data.special !== undefined) {
            let data8 = data.special;
            if (Array.isArray(data8)) {
                if (data8.length > 100) {
                    const err13 = { instancePath: instancePath + "/special", schemaPath: "#/properties/special/maxItems", keyword: "maxItems", params: { limit: 100 }, message: "must NOT have more than 100 items" };
                    if (vErrors === null) {
                        vErrors = [err13];
                    }
                    else {
                        vErrors.push(err13);
                    }
                    errors++;
                }
                const len2 = data8.length;
                for (let i2 = 0; i2 < len2; i2++) {
                    if (!(validate40(data8[i2], { instancePath: instancePath + "/special/" + i2, parentData: data8, parentDataProperty: i2, rootData, dynamicAnchors }))) {
                        if (vErrors === null)
                            vErrors = validate40.errors;
                        else
                            for (const e of validate40.errors)
                                vErrors.push(e);
                        errors = vErrors.length;
                    }
                }
            }
            else {
                const err14 = { instancePath: instancePath + "/special", schemaPath: "#/properties/special/type", keyword: "type", params: { type: "array" }, message: "must be array" };
                if (vErrors === null) {
                    vErrors = [err14];
                }
                else {
                    vErrors.push(err14);
                }
                errors++;
            }
        }
    }
    else {
        const err15 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" }, message: "must be object" };
        if (vErrors === null) {
            vErrors = [err15];
        }
        else {
            vErrors.push(err15);
        }
        errors++;
    }
    validate20.errors = vErrors;
    return errors === 0;
}
validate20.evaluated = { "props": true, "dynamicProps": false, "dynamicItems": false };
export const validate = validate20;
