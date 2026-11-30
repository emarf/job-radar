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
    ['Senior Product Manager', 'role: manager'],
    ['Engineering Manager, Frontend', 'role: manager'],
    ['Sales Engineer', 'role: sales'],
    ['Product Designer', 'role: designer'],
    ['Data Scientist', 'role: scientist'],
    ['Junior Frontend Developer', 'role: junior'],
    ['Account Executive', 'role: account'],
    ['Office Coordinator', 'role: not engineering'],
    ['Senior Android Engineer', 'role: android'],
    ['Machine Learning Engineer', 'role: machine learning'],
    ['Backend Engineer', 'role: backend'],
    ['Senior Product Engineer [Backend]', 'role: backend'],
    ['Senior Product Engineer (TS/NodeJS/Vue)', 'role: vue'],
    ['Customer Success Engineer', 'role: customer'],
    ['Site Reliability Engineer', 'role: site reliability'],
    ['Senior Software Engineer, Python', 'role: python'],
  ])('drops %s', (title, reason) => {
    expect(roleMismatch(title)).toBe(reason);
  });
});
