import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/renderer/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        wechat: {
          50: "#effdf5",
          100: "#d9fbe8",
          500: "#07c160",
          600: "#06ad56",
          700: "#048844"
        },
        ink: "#1f2329"
      },
      boxShadow: {
        panel: "0 10px 30px rgba(31, 35, 41, 0.08)"
      }
    }
  },
  plugins: []
} satisfies Config;
