/**
 * Regional synoptic context estimator (plain-language public summary).
 * Estimates dominant weather patterns (ZCAS / moisture corridor, cold front,
 * warm convective showers, dry atmospheric block, or variable weather)
 * strictly from Open-Meteo regional grid & atmospheric indicators.
 */

export const SYNOPTIC_PATTERNS = Object.freeze([
  'zcas',
  'moisture_corridor',
  'cold_front',
  'convective_heat',
  'dry_block',
  'variable',
]);

const ZCAS_WET_MONTHS = new Set([10, 11, 12, 1, 2, 3, 4]);

function meanOfValid(values) {
  const valid = (values || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) {
    return null;
  }
  return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10;
}

function isInZcasRegion(latitude, longitude) {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    latitude <= -4 &&
    latitude >= -34 &&
    longitude >= -75 &&
    longitude <= -32
  );
}

function isZcasSeason(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return false;
  }
  const month = Number(isoDate.slice(5, 7));
  return ZCAS_WET_MONTHS.has(month);
}

function computeLongestWetStreak(rainMm, thresholdMm = 2.0) {
  let longest = 0;
  let current = 0;
  for (const val of rainMm) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= thresholdMm) {
      current += 1;
      if (current > longest) {
        longest = current;
      }
    } else {
      current = 0;
    }
  }
  return longest;
}

function detectColdFrontDrop(dates, rainMm, tempMaxC) {
  let maxDrop = 0;
  let dropDate = null;

  for (let i = 1; i < dates.length; i += 1) {
    const prev1 = tempMaxC[i - 1];
    const prev2 = i >= 2 ? tempMaxC[i - 2] : null;
    const curr = tempMaxC[i];

    if (typeof curr !== 'number' || !Number.isFinite(curr)) {
      continue;
    }

    const candidates = [prev1, prev2].filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (candidates.length === 0) {
      continue;
    }

    const refHigh = Math.max(...candidates);
    const drop = Math.round((refHigh - curr) * 10) / 10;

    // Require rain on the day before, day of, or day after the temperature drop.
    const nearbyRain = [rainMm[i - 1], rainMm[i], rainMm[i + 1]].some(
      (r) => typeof r === 'number' && Number.isFinite(r) && r >= 3.0
    );

    if (nearbyRain && drop > maxDrop) {
      maxDrop = drop;
      dropDate = dates[i];
    }
  }

  return { maxTempDropC: maxDrop, tempDropDate: dropDate };
}

export function analyzeSynopticContext(city, regionalGrid) {
  if (!regionalGrid || !Array.isArray(regionalGrid.dates) || !regionalGrid.centerSeries) {
    throw new TypeError('Valid regionalGrid with dates and centerSeries is required.');
  }

  const { dates, centerSeries } = regionalGrid;
  const rainMm = centerSeries.rainMm || [];
  const cloudPct = centerSeries.cloudPct || [];
  const tempMaxC = centerSeries.tempMaxC || [];
  const humidityPct = centerSeries.humidityPct || [];

  let totalRainMm = 0;
  let rainyDays = 0;
  let peakRainMm = 0;
  let peakDate = dates[0] ?? null;

  for (let i = 0; i < dates.length; i += 1) {
    const val = rainMm[i];
    if (typeof val === 'number' && Number.isFinite(val)) {
      totalRainMm += val;
      if (val >= 1.0) {
        rainyDays += 1;
      }
      if (val > peakRainMm) {
        peakRainMm = val;
        peakDate = dates[i];
      }
    }
  }

  totalRainMm = Math.round(totalRainMm * 10) / 10;
  peakRainMm = Math.round(peakRainMm * 10) / 10;

  const longestWetStreak = computeLongestWetStreak(rainMm, 2.0);
  const avgHumidityPct = meanOfValid(humidityPct);
  const avgCloudPct = meanOfValid(cloudPct);
  const avgTempMaxC = meanOfValid(tempMaxC);
  const { maxTempDropC, tempDropDate } = detectColdFrontDrop(dates, rainMm, tempMaxC);

  const inZcasZone = isInZcasRegion(city?.latitude, city?.longitude);
  const inZcasSeason = isZcasSeason(dates[0]);
  const persistentWetPattern =
    totalRainMm >= 40 &&
    (longestWetStreak >= 4 || (rainyDays >= 7 && totalRainMm >= 60)) &&
    ((avgHumidityPct !== null && avgHumidityPct >= 72) ||
      (avgCloudPct !== null && avgCloudPct >= 65));

  let patternKey = 'variable';
  let severity = 'low';

  if (persistentWetPattern && inZcasZone && inZcasSeason) {
    patternKey = 'zcas';
    severity = totalRainMm >= 80 || peakRainMm >= 25 ? 'high' : 'moderate';
  } else if (persistentWetPattern) {
    patternKey = 'moisture_corridor';
    severity = totalRainMm >= 80 || peakRainMm >= 25 ? 'high' : 'moderate';
  } else if (maxTempDropC >= 4.0) {
    patternKey = 'cold_front';
    severity = peakRainMm >= 20 || maxTempDropC >= 7.0 ? 'high' : 'moderate';
  } else if ((rainyDays <= 2 && totalRainMm < 10) || (rainyDays <= 3 && totalRainMm < 6)) {
    patternKey = 'dry_block';
    severity = 'low';
  } else if (avgTempMaxC !== null && avgTempMaxC >= 27 && rainyDays >= 3 && totalRainMm >= 10) {
    patternKey = 'convective_heat';
    severity = peakRainMm >= 15 ? 'moderate' : 'low';
  }

  return {
    patternKey,
    severity,
    stats: {
      totalRainMm,
      rainyDays,
      longestWetStreak,
      peakRainMm,
      peakDate,
      avgHumidityPct,
      avgCloudPct,
      avgTempMaxC,
      maxTempDropC,
      tempDropDate,
    },
  };
}
