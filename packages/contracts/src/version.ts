/**
 * Versión del sistema con dos cifras a cada lado, que es como se conoce: «4.03». La consola la da con una
 * cifra de más, como «14.230.001». null si no se entiende.
 */
export function firmwareOf(text: string | null): string | null {
  const [, major, minor] = /^\s*0?(\d{1,2})\.(\d{2})/.exec(text ?? '') ?? [];
  return major === undefined ? null : `${major}.${minor}`;
}

/** Negativo si `a` es anterior a `b`. Compara por números: «1.10» va después de «1.9» y «01.05» es «1.5». */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => (version.match(/\d+/g) ?? []).map(Number)) as [
    number[],
    number[],
  ];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
