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
    'Senior Full Stack Product Software Engineer, Application Platform', // labeled fit
    'Staff Engineer, Design Systems',
    'Senior / Staff Product Engineer, Applied AI', // AI product work is often full-stack TypeScript
    'Senior Frontend Engineer, Web Performance', // own stack keeps an off-stack word
    'Senior Developer (Contentful)', // labeled fit
    'Senior Software Engineer, Content Creation', // labeled fit: only "content engineer" is off-stack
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
    // from the 2026-12-03 labels: every one of these was a "no"
    ['Senior Analytics Engineer, Growth Alliance', 'analytics'],
    ['Business Systems Engineer III, Atlassian Platforms', 'business systems'],
    ['Senior AI Enablement Engineer, GTM', 'enablement'],
    ['Software Engineer, Trust & Safety', 'trust & safety'],
    ['Incident Response Engineer', 'incident'],
    ['Senior Infra Engineer: Observability', 'infra'],
    ['Senior Platform Engineer', 'platform'],
    ['Software Engineer - Pipelines', 'pipelines'],
    ['Senior Software Engineer, Distributed Systems', 'distributed systems'],
    // from the second round of labels
    ['Success Engineer (EU)', 'success'],
    ['Developer Success Engineer', 'success'],
    ['Solution Architect (APAC)', 'solution'],
    ['GRC Controls Automation Engineer', 'grc'],
    ['FinOps Engineer', 'finops'],
    ['Integration Engineer, Metronome', 'integration'],
    ['Content Engineer', 'content engineer'],
    ['CI Engineer', 'ci'],
    ['Container Engineer', 'container'],
    ['Performance Engineer - Benchmarking', 'performance'],
    ['Software Engineer - Storage', 'storage'],
  ])('drops %s', (title, reason) => {
    expect(roleMismatch(title)).toBe(reason);
  });
});
