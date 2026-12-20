import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      'packages/db/drizzle/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      // Con noUncheckedIndexedAccess, `!` tras comprobar límites es la forma explícita aceptada.
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': 'off',
    },
  },
  {
    // Regla de arquitectura: los prompts solo se ensamblan en prompts/builder.ts.
    files: ['**/*.{ts,tsx}'],
    ignores: ['prompts/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name='replace'][callee.object.name=/[pP]rompt/]",
          message: 'Prohibido usar .replace() sobre prompts: usa prompts/builder.ts.',
        },
      ],
    },
  },
  prettier,
);
