export interface TestimonialMeta {
  name: string;
  company: string | null;
  image?: string;
}

/** Fictional: the real recommendations are not published with the code. */
export const TESTIMONIALS_META: TestimonialMeta[] = [
  { name: 'Example Person 1', company: null },
  { name: 'Example Person 2', company: null, image: '/images/avatar-placeholder.png' },
  { name: 'Example Person 3', company: 'Northwind', image: '/images/avatar-placeholder.png' },
  { name: 'Example Person 4', company: 'Contoso', image: '/images/avatar-placeholder.png' },
  { name: 'Example Person 5', company: 'Fabrikam', image: '/images/avatar-placeholder.png' },
  { name: 'Example Person 6', company: null },
  { name: 'Example Person 7', company: null },
  { name: 'Example Person 8', company: null },
  { name: 'Example Person 9', company: null },
];
