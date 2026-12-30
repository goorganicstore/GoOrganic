import { sendJson, methodNotAllowed } from '../../http.js';

const PINCODE_RE = /\b([1-9][0-9]{5})\b/;

function uniqueParts(parts) {
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const clean = String(part || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * GET /api/location/reverse?lat=13.0827&lon=80.2707
 * Server-side reverse geocoding via OpenStreetMap Nominatim so the browser
 * never needs extra third-party CSP origins and carries a compliant User-Agent.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon') ?? url.searchParams.get('lng'));

    if (
      !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180
    ) {
      return sendJson(res, 400, { error: 'Valid lat and lon coordinates are required' });
    }

    const nominatimUrl = new URL('https://nominatim.openstreetmap.org/reverse');
    nominatimUrl.searchParams.set('format', 'jsonv2');
    nominatimUrl.searchParams.set('lat', String(lat));
    nominatimUrl.searchParams.set('lon', String(lon));
    nominatimUrl.searchParams.set('addressdetails', '1');
    nominatimUrl.searchParams.set('zoom', '18');
    nominatimUrl.searchParams.set('accept-language', 'en');

    const geoRes = await fetch(nominatimUrl.toString(), {
      headers: {
        'User-Agent': 'GoOrganic-Storefront/1.0 (+https://goorganic.co.in)',
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(10000)
    });

    const data = await geoRes.json().catch(() => ({}));
    if (!geoRes.ok || data.error) {
      return sendJson(res, 502, {
        error: data.error || 'Could not resolve street address for your GPS coordinates',
        lat,
        lng: lon
      });
    }

    const addr = data.address || {};
    const street = [addr.house_number, addr.house_name, addr.road].filter(Boolean).join(' ').trim();
    const districtClean = addr.city_district && !/^Zone\s+\d+/i.test(addr.city_district)
      ? addr.city_district
      : '';
    const areaParts = uniqueParts([
      addr.amenity || addr.building || addr.shop,
      street,
      addr.quarter || addr.neighbourhood || addr.residential || addr.hamlet,
      addr.suburb || addr.locality || districtClean
    ]);

    const city = String(
      addr.city || addr.town || addr.village || addr.municipality || addr.state_district || ''
    ).trim().slice(0, 60);
    const state = String(addr.state || '').trim().slice(0, 60);
    const rawPin = String(addr.postcode || data.display_name || '');
    const pinMatch = rawPin.match(PINCODE_RE);
    const pincode = pinMatch ? pinMatch[1] : '';

    let line1 = areaParts.join(', ').slice(0, 160);
    if (!line1 && data.display_name) {
      line1 = String(data.display_name).split(',').slice(0, 3).join(',').trim().slice(0, 160);
    }

    const fullAddress = uniqueParts([line1, city, state, pincode]).join(', ').slice(0, 160);

    return sendJson(res, 200, {
      ok: true,
      lat,
      lng: lon,
      line1,
      city,
      state,
      pincode,
      fullAddress: fullAddress || line1,
      displayName: String(data.display_name || '')
    });
  } catch (error) {
    return sendJson(res, error.status || 502, {
      error: error.message || 'Location lookup failed'
    });
  }
}
