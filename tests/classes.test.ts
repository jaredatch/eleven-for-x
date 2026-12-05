import { describe, expect, it } from 'vitest';
import { present } from '../src/core/classes.ts';
import { defineFeature, type Feature } from '../src/core/feature.ts';
import { resolve } from '../src/core/settings.ts';

const features: Feature[] = [
  defineFeature({
    id: 'metrics',
    name: '',
    description: '',
    default: true,
    options: {
      hideForYou: { type: 'toggle', default: true, label: '' },
      likes: {
        type: 'choice',
        default: 'hover',
        label: '',
        choices: [
          { value: 'hide', label: '' },
          { value: 'hover', label: '' },
        ],
      },
      width: { type: 'range', default: 700, min: 600, max: 1000, step: 20, unit: 'px', label: '' },
    },
  }),
  defineFeature({ id: 'off', name: '', description: '', default: false }),
];

describe('present', () => {
  it('turns settings into classes and variables', () => {
    expect(present(resolve({}, features), features)).toEqual({
      classes: [
        'eleven',
        'eleven-metrics',
        'eleven-metrics--hide-for-you',
        'eleven-metrics--likes-hover',
      ],
      vars: { '--eleven-metrics-width': '700px' },
    });
  });

  it('emits nothing when Eleven is off', () => {
    expect(present(resolve({ disabled: true }, features), features)).toEqual({
      classes: [],
      vars: {},
    });
  });
});
