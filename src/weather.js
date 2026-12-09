// METAR observations change less frequently than people view a flight room.
export function createWeatherLookup(fetchImpl = fetch) {
  const cache = new Map();
  const pending = new Map();

  // Request the station’s NOAA observation and extract its time, temperature and wind speed.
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
        const clientError = response?.status >= 400 && response.status < 500 && response.status !== 408;
        if (attempt === 1 || clientError) throw error;
      }
    }
  }

  // Save the new weather report or label a recent saved report as stale if the weather service fails.
  async function refresh(station, cached) {
    try {
      const data = await observation(station);
      if (cache.size >= 256 && !cache.has(station)) cache.delete(cache.keys().next().value);
      const lifetime = data ? 5 * 60_000 : 30_000;
      cache.set(station, { data, expires: Date.now() + lifetime });
      return { data };
    } catch (error) {
      if (cached?.data && Date.now() - Date.parse(cached.data.time) < 3 * 3_600_000) {
        return { data: cached.data, stale: true };
      }
      throw error;
    }
  }

  // Return a fresh saved observation or join the request already running for this station.
  return async function lookup(station) {
    const cached = cache.get(station);
    if (cached && Date.now() < cached.expires) return { data: cached.data };
    // Anyone checking the same airport can share the weather request already in progress.
    if (!pending.has(station)) {
      pending.set(station, refresh(station, cached).finally(() => pending.delete(station)));
    }
    return pending.get(station);
  };
}
