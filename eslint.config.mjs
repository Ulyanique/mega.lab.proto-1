import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  {
    rules: {
      /**
       * Правило из React Compiler считает ошибкой setState внутри эффекта. В лаборатории это
       * осознанный приём: эффекты синхронизируют внешние движки (three.js, реестр) и выставляют
       * подпись/ошибку один раз на изменение данных. Держим как предупреждение, а не ошибку.
       */
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", ".data/**"]),
]);
