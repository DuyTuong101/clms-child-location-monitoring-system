import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const harnessDirectory = import.meta.dirname;
const geofenceDirectory = resolve(harnessDirectory, '../../src/geofences');
const oracleModules = ['oracle.ts', 'generator.ts', 'report.ts'];
const importPattern =
  /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;

function importsOf(fileName: string): string[] {
  const source = readFileSync(join(harnessDirectory, fileName), 'utf8');
  return [...source.matchAll(importPattern)].map(
    (match) => match[1] ?? match[2] ?? match[3],
  );
}

function harnessFiles(): string[] {
  return readdirSync(harnessDirectory).filter((name) => name.endsWith('.ts'));
}

describe('reliability harness independence', () => {
  it('keeps the oracle, generator, and report on Node built-ins and each other', () => {
    const allowed = new Set(
      oracleModules.map((name) => `./${name.replace(/\.ts$/, '.js')}`),
    );
    const violations = harnessFiles()
      .filter((name) => oracleModules.includes(name))
      .flatMap((name) =>
        importsOf(name)
          .filter(
            (specifier) =>
              !specifier.startsWith('node:') && !allowed.has(specifier),
          )
          .map((specifier) => `${name} imports ${specifier}`),
      );
    expect(violations).toEqual([]);
  });

  it('keeps every harness module away from backend geofence code', () => {
    const violations = harnessFiles().flatMap((name) =>
      importsOf(name)
        .filter((specifier) =>
          specifier.startsWith('.')
            ? resolve(harnessDirectory, specifier).startsWith(geofenceDirectory)
            : specifier.includes('geofences'),
        )
        .map((specifier) => `${name} imports ${specifier}`),
    );
    expect(violations).toEqual([]);
  });
});
