import type { CoordinateFormat } from '../types/geospatial';

export function formatSingleCoordinate(
  value: number,
  axis: 'lat' | 'lng',
  format: CoordinateFormat
): string {
  const hemisphere =
    axis === 'lat' ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'O';
  const abs = Math.abs(value);

  if (format === 'DD') {
    return `${abs.toFixed(5)}° ${hemisphere}`;
  }

  const degrees = Math.floor(abs);
  const minutesFloat = (abs - degrees) * 60;
  const minutes = Math.floor(minutesFloat);
  const seconds = (minutesFloat - minutes) * 60;

  return `${degrees}° ${String(minutes).padStart(2, '0')}' ${seconds.toFixed(1).padStart(4, '0')}" ${hemisphere}`;
}

export function formatCoordinatePair(
  lat: number,
  lng: number,
  format: CoordinateFormat
): string {
  return `${formatSingleCoordinate(lat, 'lat', format)}, ${formatSingleCoordinate(lng, 'lng', format)}`;
}

export function formatMetricNumber(value: number, decimals = 2): string {
  return new Intl.NumberFormat('es-MX', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}
