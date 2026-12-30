import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { loadAllLanguages } from './i18n';
await loadAllLanguages(); // screens render at once in tests; loading on demand is tested in i18n-loading.test.tsx
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); vi.unstubAllGlobals(); });
