// Its own module so the lazy import in motion-provider.tsx pulls only the feature bundle;
// `import('framer-motion')` would ship the whole package namespace.
export { domMax as default } from 'framer-motion';
