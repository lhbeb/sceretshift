export interface AddressSuggestion {
  id: string;
  streetAddress: string;
  city: string;
  state: string;
  postcode: string;
  label: string;
}

interface PhotonFeature {
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    town?: string;
    village?: string;
    locality?: string;
    county?: string;
    state?: string;
    postcode?: string;
    countrycode?: string;
  };
}

interface GeoapifyFeature {
  properties?: {
    place_id?: string;
    address_line1?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    postcode?: string;
    country_code?: string;
  };
}

const US_BBOX = '-179.15,18.91,-66.93,71.39';
const GEOAPIFY_KEY = import.meta.env.VITE_GEOAPIFY_API_KEY?.trim() || '';

function dedupeSuggestions(items: AddressSuggestion[]): AddressSuggestion[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.streetAddress}|${item.city}|${item.state}|${item.postcode}`.toLowerCase();
    if (!item.streetAddress || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function searchWithGeoapify(query: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const url = `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(query)}&filter=countrycode:us&limit=6&apiKey=${encodeURIComponent(GEOAPIFY_KEY)}`;
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const data = (await response.json()) as { features?: GeoapifyFeature[] };
  const mapped: AddressSuggestion[] = [];

  for (const [index, feature] of (data.features ?? []).entries()) {
    const props = feature.properties;
    if (!props || props.country_code?.toLowerCase() !== 'us') continue;
    const streetAddress =
      [props.housenumber, props.street].filter(Boolean).join(' ').trim() ||
      props.address_line1?.trim() ||
      '';
    const city = (props.city || props.town || props.village || '').trim();
    const state = (props.state || '').trim();
    const postcode = (props.postcode || '').trim();
    if (!streetAddress) continue;
    const secondary = [city, [state, postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    mapped.push({
      id: props.place_id || `geo-${index}`,
      streetAddress,
      city,
      state,
      postcode,
      label: secondary ? `${streetAddress}, ${secondary}` : streetAddress,
    });
  }

  return dedupeSuggestions(mapped).slice(0, 5);
}

async function searchWithPhoton(query: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8&lang=en&bbox=${US_BBOX}`;
  const response = await fetch(url, { signal });
  if (!response.ok) return [];
  const data = (await response.json()) as { features?: PhotonFeature[] };
  const mapped: AddressSuggestion[] = [];

  for (const [index, feature] of (data.features ?? []).entries()) {
    const props = feature.properties;
    if (!props || props.countrycode?.toUpperCase() !== 'US') continue;
    const streetPart = [props.housenumber, props.street].filter(Boolean).join(' ').trim();
    const streetAddress = streetPart || props.name?.trim() || '';
    const city = (props.city || props.town || props.village || props.locality || '').trim();
    const state = (props.state || '').trim();
    const postcode = (props.postcode || '').trim();

    if (!streetAddress || (streetAddress.toLowerCase() === city.toLowerCase() && !props.street)) {
      continue;
    }

    const secondary = [city, [state, postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    mapped.push({
      id: `${props.osm_type ?? 'p'}-${props.osm_id ?? index}-${index}`,
      streetAddress,
      city,
      state,
      postcode,
      label: secondary ? `${streetAddress}, ${secondary}` : streetAddress,
    });
  }

  return dedupeSuggestions(mapped).slice(0, 5);
}

export async function searchUSAddresses(
  rawQuery: string,
  stateHint?: string,
  signal?: AbortSignal,
): Promise<AddressSuggestion[]> {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 3) return [];

  const normalizedHint = stateHint?.trim();
  const query =
    normalizedHint && !trimmed.toLowerCase().includes(normalizedHint.toLowerCase())
      ? `${trimmed}, ${normalizedHint}`
      : trimmed;

  try {
    if (GEOAPIFY_KEY) {
      const results = await searchWithGeoapify(query, signal);
      if (results.length) return results;
    }
    return await searchWithPhoton(query, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return [];
    }
    return [];
  }
}
