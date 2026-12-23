import tseslint from 'typescript-eslint';
export default tseslint.config({ ignores: ['web/dist', 'web/api.d.ts'] }, ...tseslint.configs.recommended);
