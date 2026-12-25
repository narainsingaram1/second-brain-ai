import paneQueries from "./scripts/postcss-pane-queries.mjs";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

export default { plugins: [tailwindcss(), paneQueries(), autoprefixer()] };
