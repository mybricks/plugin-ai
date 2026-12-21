/** @type {import('tailwindcss').Config} */
module.exports = {
  // 插件自治样式：preflight 必须关（全局 reset 会污染宿主页面），
  // prefix 防宿主/引擎同有 Tailwind 时类名撞车
  content: ["packages/plugin/src/**/*.{ts,tsx}", "packages/playground/src/**/*.{ts,tsx}"],
  prefix: "coding-plugin-",
  corePlugins: { preflight: false },
  theme: {
    extend: {
      borderRadius: { wx: "8px" },
      colors: { wxborder: "#e5e7eb" },
    },
  },
  plugins: [],
};
