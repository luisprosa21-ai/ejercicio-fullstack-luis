import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'remotion', include: ['src/**/*.test.ts'] } });
