import { describe, expect, it } from 'vitest';
import { sniffMimeType } from '../catalog/catalog';
import { detectTextKind, formatHexPlainText, formatHexRows, prettyFormatXml } from './HexDumpViewer';

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('HexDumpViewer formatting', () => {
  it('groups bytes into 16-byte rows with hex offsets and ASCII column', () => {
    const input = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x48, 0x69, 0x21,
    ]);

    const rows = formatHexRows(input);
    expect(rows).toHaveLength(2);
    expect(rows[0].offset).toBe('00000000');
    expect(rows[0].bytes).toHaveLength(16);
    expect(rows[0].ascii.join('')).toBe('.PNG........IHDR');

    expect(rows[1].offset).toBe('00000010');
    expect(rows[1].bytes).toEqual([0x48, 0x69, 0x21]);
    expect(rows[1].ascii.join('')).toBe('Hi!');
  });

  it('formats plain text hexdump with 8+8 byte spacing and padded last row', () => {
    const rows = formatHexRows(new Uint8Array([0x41, 0x00, 0x7a]));
    const text = formatHexPlainText(rows);
    expect(text).toBe('00000000  41 00 7a                                          |A.z|');
  });
});

describe('content sniffing and XML formatting', () => {
  it('sniffs XML, SVG, HTML, JSON, WebVTT, and ZIP from leading bytes', () => {
    expect(sniffMimeType(utf8('<?xml version="1.0" encoding="UTF-8"?><rss><channel/></rss>'))).toBe('application/xml');
    expect(sniffMimeType(utf8('  <?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml');
    expect(sniffMimeType(utf8('<!DOCTYPE html><html></html>'))).toBe('text/html');
    expect(sniffMimeType(utf8('{"hello": "world"}'))).toBe('application/json');
    expect(sniffMimeType(utf8('WEBVTT\n\n00:00.000 --> 00:01.000\nHi'))).toBe('text/vtt');
    expect(sniffMimeType(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe('application/zip');
  });

  it('selects formatted viewer for XML/JSON/text and hex for binary', () => {
    const xml = utf8('<?xml version="1.0"?><feed><entry/></feed>');
    expect(detectTextKind(xml, sniffMimeType(xml))).toBe('xml');

    const binary = new Uint8Array([0x00, 0xff, 0x10, 0x02, 0x89]);
    expect(detectTextKind(binary, sniffMimeType(binary))).toBeUndefined();
  });

  it('pretty-prints minified XML with indentation', () => {
    const formatted = prettyFormatXml('<?xml version="1.0"?><root><item id="1"><name>Bouquet</name></item></root>');
    expect(formatted).toBe(
      [
        '<?xml version="1.0"?>',
        '<root>',
        '  <item id="1">',
        '    <name>Bouquet</name>',
        '  </item>',
        '</root>',
      ].join('\n')
    );
  });
});
