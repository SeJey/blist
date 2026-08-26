/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './main.js',
    './settings.js',
    './auth.js',
    './app/**/*.js',
    './ui/**/*.js',
    './utils/**/*.js',
    './api/**/*.js',
  ],
  // Matches the default Tailwind CDN build (cdn.tailwindcss.com serves the
  // stock theme with no customization), so output is class-for-class identical.
  theme: {
    extend: {},
  },
  plugins: [],
};
