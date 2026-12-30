// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';

import { createValidationErrorResponse, createServerErrorResponse } from '@/lib/api/utils';

describe('createValidationErrorResponse', () => {
  it('should use provided error message', async () => {
    const res = createValidationErrorResponse('campo requerido');
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error).toBe('campo requerido');
  });

  it('should use default message when errorMessage is undefined', async () => {
    const res = createValidationErrorResponse(undefined);
    const data = await res.json();
    expect(data.error).toBe('Datos inválidos');
  });
});

describe('createServerErrorResponse', () => {
  it('should return 500 with default message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = createServerErrorResponse(new Error('boom'));
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error).toBe('Error al procesar la solicitud');
    spy.mockRestore();
  });
});
