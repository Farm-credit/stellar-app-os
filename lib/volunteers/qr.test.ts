import { describe, expect, it } from 'vitest';
import {
  buildAttendanceQrPayload,
  buildTreeTagQrPayload,
  createAttendanceToken,
  createTreeAssetId,
  isAttendanceToken,
  parseAttendanceQrPayload,
  parseTreeTagQrPayload,
} from './qr';

const eventId = '123e4567-e89b-12d3-a456-426614174000';
const token = 'a'.repeat(24);

describe('attendance QR helpers', () => {
  it('creates opaque tokens and round-trips attendance QR payloads', () => {
    const generated = createAttendanceToken();
    expect(generated).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(isAttendanceToken(generated)).toBe(true);
    const payload = buildAttendanceQrPayload(eventId, token);
    expect(payload).toBe(`farmcredit://attendance/${eventId}/${token}`);
    expect(parseAttendanceQrPayload(payload)).toEqual({ eventId, token });
  });

  it('rejects malformed, cross-prefix, and short attendance payloads', () => {
    expect(parseAttendanceQrPayload('')).toBeNull();
    expect(parseAttendanceQrPayload('farmcredit://tree-tag/FC-ABC')).toBeNull();
    expect(parseAttendanceQrPayload('farmcredit://attendance/not-a-uuid/' + token)).toBeNull();
    expect(parseAttendanceQrPayload(`farmcredit://attendance/${eventId}/short`)).toBeNull();
    expect(parseAttendanceQrPayload('https://example.com/' + token)).toBeNull();
  });

  it('only accepts the exact canonical attendance URI shape', () => {
    const payload = buildAttendanceQrPayload(eventId, token);
    expect(
      parseAttendanceQrPayload(`farmcredit://attendance/${eventId.toUpperCase()}/${token}`)
    ).toEqual({ eventId, token });
    expect(parseAttendanceQrPayload(`${payload}/`)).toBeNull();
    expect(parseAttendanceQrPayload(`farmcredit://attendance//${eventId}/${token}`)).toBeNull();
    expect(parseAttendanceQrPayload(`${payload}?extra=1`)).toBeNull();
    expect(parseAttendanceQrPayload(`${payload}#fragment`)).toBeNull();
    expect(parseAttendanceQrPayload(`farmcredit://user@attendance/${eventId}/${token}`)).toBeNull();
    expect(parseAttendanceQrPayload(`farmcredit://attendance:443/${eventId}/${token}`)).toBeNull();
    expect(parseAttendanceQrPayload(`farmcredit://attendance/${eventId}%2F${token}`)).toBeNull();
    expect(
      parseAttendanceQrPayload(`farmcredit://attendance/${eventId}/${token}/extra`)
    ).toBeNull();
  });
});

describe('tree tag QR helpers', () => {
  it('generates readable unique asset ids in the documented format', () => {
    const id = createTreeAssetId(eventId, 1_700_000_000_000, () => Buffer.from('a1b2c3d4', 'hex'));
    expect(id).toBe(`FC-123E45-${(1_700_000_000_000).toString(36).toUpperCase()}-A1B2C3D4`);
    expect(
      createTreeAssetId(eventId, 1_700_000_000_000, () => Buffer.from('ffffffff', 'hex'))
    ).not.toBe(id);
  });

  it('round-trips tree tag QR payloads and rejects wrong networks', () => {
    const assetId = 'FC-123E45-TEST-A1B2C3D4';
    const payload = buildTreeTagQrPayload(assetId, eventId, 'testnet');
    expect(payload).toBe(`farmcredit://tree-tag/${assetId}?event=${eventId}&network=testnet`);
    expect(parseTreeTagQrPayload(payload)).toEqual({ assetId, eventId, network: 'testnet' });
    expect(parseTreeTagQrPayload(payload.replace('testnet', 'futurenet'))).toBeNull();
    expect(parseTreeTagQrPayload(payload.replace(eventId, 'bad'))).toBeNull();
    expect(parseTreeTagQrPayload('https://example.com/tree')).toBeNull();
  });

  it('rejects malformed encodings, unsafe asset ids, and tampered query strings', () => {
    const assetId = 'FC-123E45-TEST-A1B2C3D4';
    const payload = buildTreeTagQrPayload(assetId, eventId, 'testnet');

    expect(
      parseTreeTagQrPayload(`farmcredit://tree-tag/FC-%E0%A4%A?event=${eventId}&network=testnet`)
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(`farmcredit://tree-tag/FC-%ZZ?event=${eventId}&network=testnet`)
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(
        `farmcredit://tree-tag/${assetId.slice(0, 8)}%2F${assetId.slice(8)}?event=${eventId}&network=testnet`
      )
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(
        `farmcredit://tree-tag/nested/${assetId}?event=${eventId}&network=testnet`
      )
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(`farmcredit://tree-tag/FC%20TAG?event=${eventId}&network=testnet`)
    ).toBeNull();
    expect(parseTreeTagQrPayload(`${payload}&extra=1`)).toBeNull();
    expect(parseTreeTagQrPayload(`${payload}&network=testnet`)).toBeNull();
    expect(parseTreeTagQrPayload(`${payload}#fragment`)).toBeNull();
    expect(
      parseTreeTagQrPayload(
        `farmcredit://user@tree-tag/${assetId}?event=${eventId}&network=testnet`
      )
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(
        `farmcredit://tree-tag:443/${assetId}?event=${eventId}&network=testnet`
      )
    ).toBeNull();
    expect(parseTreeTagQrPayload(payload.replace('?event=', '?event=bad&event='))).toBeNull();
  });

  it('requires tree asset ids to satisfy the database length bounds', () => {
    expect(
      parseTreeTagQrPayload(`farmcredit://tree-tag/FC-1234?event=${eventId}&network=testnet`)
    ).toBeNull();
    expect(
      parseTreeTagQrPayload(`farmcredit://tree-tag/FC-12345?event=${eventId}&network=testnet`)
    ).toEqual({ assetId: 'FC-12345', eventId, network: 'testnet' });
    expect(
      parseTreeTagQrPayload(
        `farmcredit://tree-tag/${'A'.repeat(121)}?event=${eventId}&network=testnet`
      )
    ).toBeNull();
  });
});
