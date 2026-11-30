import { describe, expect, it } from 'vitest';
import { roleMismatch } from './role.ts';

describe('roleMismatch', () => {
  it.each([
    'Senior Frontend Engineer',
    'Software Engineer',
    'Senior Full-Stack Engineer (Node.js)',
    'Fullstack Developer',
    'Frontend Lead', // no "engineer", but the own stack
    'Product Engineer',
    'Senior Software Engineer, Web Platform', // "platform" is off-stack, "web" is the own stack
    'Staff Engineer, Design Systems',
    'Senior / Staff Product Engineer, Applied AI', // AI product work is often full-stack TypeScript
    'Senior Engineer, Developer Platform', // platform teams often write TypeScript tooling
  ])('keeps %s', (title) => {
    expect(roleMismatch(title)).toBeNull();
  });

  it.each([
    ['Senior Product Manager', 'manager'],
    ['Engineering Manager, Frontend', 'manager'],
    ['Sales Engineer', 'sales'],
    ['Product Designer', 'designer'],
    ['Data Scientist', 'scientist'],
    ['Junior Frontend Developer', 'junior'],
    ['Account Executive', 'account'],
    ['Office Coordinator', 'not engineering'],
    ['Senior Android Engineer', 'android'],
    ['Machine Learning Engineer', 'machine learning'],
    ['Backend Engineer', 'backend'],
    ['Senior Product Engineer [Backend]', 'backend'],
    ['Senior Product Engineer (TS/NodeJS/Vue)', 'vue'],
    ['Customer Success Engineer', 'customer'],
    ['Site Reliability Engineer', 'site reliability'],
    ['Senior Software Engineer, Python', 'python'],
    ['Senior Software Engineer .NET SDK - Language Clients', '.net'],
    ['C++ Developer', 'c++'],
    ['Senior Engineer, Gameplay', 'gameplay'],
    ['IT Systems Engineer', 'it'],
    ['Partner Engineer', 'partner'],
    ['Forward Deployed Engineer, Agentic Platform', 'forward deployed'],
    ['Senior Database Reliability Engineer', 'reliability'],
    ['Research Engineer', 'research'],
  ])('drops %s', (title, reason) => {
    expect(roleMismatch(title)).toBe(reason);
  });
});
