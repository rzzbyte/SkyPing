// METAR observations change less frequently than people view a flight room.
export function createWeatherLookup(fetchImpl = fetch) {
  const cache = new Map();
  const pending = new Map();

  async function observation(station) {
    const url = "https://aviationweather.gov/api/data/metar?ids=" + station + "&format=json";
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await fetchImpl(url, {
          headers: { "User-Agent": "SkyPing-CIS355/1.0", Accept: "application/json" },
          signal: AbortSignal.timeout(3500)
        });
        if (!response.ok) throw new Error("Weather service unavailable");
        const rows = response.status === 204 ? [] : await response.json();
        const row = rows.find(item => item.icaoId === station);
        return row ? { station, time: new Date(row.obsTime * 1000).toISOString(), temperature: row.temp, wind: row.wspd } : null;
      } catch (error) {
        if (attempt || (response && response.status >= 400 && response.status < 500 && response.status !== 408)) throw error;
      }
    }
  }

  return async function lookup(station) {
    const cached = cache.get(station);
    if (cached && Date.now() < cached.expires) return { data: cached.data };
    if (!pending.has(station)) {
      const request = observation(station).then(data => {
        if (cache.size >= 256 && !cache.has(station)) cache.delete(cache.keys().next().value);
        cache.set(station, { data, expires: Date.now() + (data ? 300000 : 30000) });
        return { data };
      }).catch(error => {
        if (cached?.data && Date.now() - Date.parse(cached.data.time) < 3 * 3600000) {
          return { data: cached.data, stale: true };
        }
        throw error;
      }).finally(() => pending.delete(station));
      pending.set(station, request);
    }
    return pending.get(station);
  };
}
