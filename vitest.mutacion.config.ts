import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

// Stryker ejecuta las pruebas en hilos, donde cambiar TZ no tiene efecto.
export default mergeConfig(base, defineConfig({ test: { exclude: [...configDefaults.exclude, 'lib/__tests__/timezone.test.ts'] } }));
