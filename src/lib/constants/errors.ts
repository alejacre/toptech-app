// Server-side fallback strings (API routes have no next-intl context).
// User-facing copy lives in messages/*.json.
export const ERRORS = {
  validation: {
    invalidEmail: 'Por favor ingresa un email válido',
    requiredField: 'Este campo es obligatorio',
  },
  api: {
    generic: 'Error inesperado',
    rateLimit: 'Demasiadas solicitudes. Intenta de nuevo más tarde.',
  },
} as const;
