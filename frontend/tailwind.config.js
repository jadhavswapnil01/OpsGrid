/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // OpsGrid custom theme extensions can go here
    },
  },
  plugins: [],
  darkMode: 'class',
}