import { describe, it, expect } from 'vitest';
import {
  collectEnvIssues,
  loadEnvConfig,
  requiredServerEnvKeys,
  requiredPublicEnvKeys,
  type EnvSource,
} from './schema';

const validSource = (): EnvSource => ({
  PAYCREST_API_KEY: 'pk',
  PAYCREST_WEBHOOK_SECRET: 'whsec',
  BASE_PRIVATE_KEY: '0xabc',
  BASE_RETURN_ADDRESS: '0x0000000000000000000000000000000000000000',
  BASE_RPC_URL: 'https://base.example',
  STELLAR_SOROBAN_RPC_URL: 'https://soroban.example',
  STELLAR_HORIZON_URL: 'https://horizon.example',
  DATABASE_URL: 'postgresql://localhost:5432/test',
  NEXT_PUBLIC_STELLAR_SOROBAN_RPC_URL: 'https://soroban.example',
  NEXT_PUBLIC_BASE_RETURN_ADDRESS: '0x0000000000000000000000000000000000000000',
  NEXT_PUBLIC_STELLAR_USDC_ISSUER: 'GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTQSXUSMIQ75XABZEYYWRB6HP',
});

describe('config/schema env validation (#1635)', () => {
  describe('collectEnvIssues', () => {
    it('reports no issues for a complete environment', () => {
      expect(collectEnvIssues(validSource())).toEqual({
        missingServerKeys: [],
        missingPublicKeys: [],
        forbiddenPublicKeys: [],
      });
    });

    it('reports every missing server variable, not just the first', () => {
      const issues = collectEnvIssues({});

      expect(issues.missingServerKeys).toEqual([...requiredServerEnvKeys]);
    });

    it('reports missing public variables separately from server variables', () => {
      const source = { ...validSource() };
      delete source.NEXT_PUBLIC_STELLAR_USDC_ISSUER;

      const issues = collectEnvIssues(source);

      expect(issues.missingServerKeys).toEqual([]);
      expect(issues.missingPublicKeys).toEqual(['NEXT_PUBLIC_STELLAR_USDC_ISSUER']);
    });

    it('treats empty and whitespace-only values as missing', () => {
      const source = { ...validSource(), PAYCREST_API_KEY: '   ', BASE_RPC_URL: '' };

      expect(collectEnvIssues(source).missingServerKeys).toEqual([
        'PAYCREST_API_KEY',
        'BASE_RPC_URL',
      ]);
    });

    it('flags secret values set under the NEXT_PUBLIC_ prefix', () => {
      const source = {
        ...validSource(),
        NEXT_PUBLIC_PAYCREST_API_KEY: 'leaked',
      };

      expect(collectEnvIssues(source).forbiddenPublicKeys).toEqual([
        'NEXT_PUBLIC_PAYCREST_API_KEY',
      ]);
    });

    it('does not flag forbidden keys that are set but empty', () => {
      const source = { ...validSource(), NEXT_PUBLIC_BASE_PRIVATE_KEY: '' };

      expect(collectEnvIssues(source).forbiddenPublicKeys).toEqual([]);
    });
  });

  describe('loadEnvConfig (fail fast)', () => {
    it('returns typed server and public values when valid', () => {
      const env = loadEnvConfig(validSource());

      expect(env.server.PAYCREST_API_KEY).toBe('pk');
      expect(env.server.STELLAR_HORIZON_URL).toBe('https://horizon.example');
      expect(env.public.NEXT_PUBLIC_STELLAR_USDC_ISSUER).toBe(
        'GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTQSXUSMIQ75XABZEYYWRB6HP',
      );
    });

    it('returns only the declared keys', () => {
      const env = loadEnvConfig({ ...validSource(), UNRELATED: 'x' });

      expect(Object.keys(env.server).sort()).toEqual([...requiredServerEnvKeys].sort());
      expect(Object.keys(env.public).sort()).toEqual([...requiredPublicEnvKeys].sort());
    });

    it('throws one error naming every missing variable', () => {
      const source = validSource();
      delete source.PAYCREST_API_KEY;
      delete source.BASE_RPC_URL;
      delete source.NEXT_PUBLIC_STELLAR_USDC_ISSUER;

      let message = '';
      try {
        loadEnvConfig(source);
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toContain('Missing required server env vars: PAYCREST_API_KEY, BASE_RPC_URL');
      expect(message).toContain(
        'Missing required public env vars: NEXT_PUBLIC_STELLAR_USDC_ISSUER',
      );
    });

    it('fails before returning anything when a forbidden secret is exposed', () => {
      expect(() =>
        loadEnvConfig({ ...validSource(), NEXT_PUBLIC_BASE_PRIVATE_KEY: '0xdead' }),
      ).toThrow(/NEXT_PUBLIC_BASE_PRIVATE_KEY/);
    });

    it('throws when the source is completely empty', () => {
      expect(() => loadEnvConfig({})).toThrow('Invalid environment configuration');
    });
  });

  describe('direct process.env reads (not yet implemented)', () => {
    it.todo('notification adapters read configuration from the validated env, not process.env');
    it.todo('no module outside src/lib/config reads process.env for required settings');
  });
});
