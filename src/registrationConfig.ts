// Set this only once the final, Redsys-specific PDF has been approved and added to public/documents.
export const termsUrl = import.meta.env.VITE_TERMS_PUBLISHED === 'true'
  ? '/documents/terms-and-conditions.pdf' : undefined;
