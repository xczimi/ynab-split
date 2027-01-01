import * as path from "path";
import { VueLoaderPlugin } from "vue-loader";
import { fileURLToPath } from "url";
import webpack from "webpack";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default {
  entry: "./src/main.js",
  output: {
    filename: "build.js",
    // Resolve asset URLs (icon fonts) relative to wherever build.js was loaded from,
    // so they work both at the dev-server root and under /ynab-split/ on GitHub Pages.
    publicPath: "auto",
    path: path.resolve(__dirname, "./dist"),
  },
  devServer: {
    static: path.resolve(__dirname, "./public"),
    // index.html loads dist/build.js, so serve the bundle from /dist/ in development too.
    devMiddleware: { publicPath: "/dist/" },
  },
  module: {
    rules: [
      {
        test: /\.vue$/,
        use: ["vue-loader"],
      },
      {
        test: /\.css$/,
        use: [
          'style-loader',
          'css-loader'
        ]
      },
    ],
  },
  plugins: [
    new VueLoaderPlugin(),
    new webpack.DefinePlugin({
      __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
      'process.env.VUE_APP_REDIRECT_URI': JSON.stringify(process.env.VUE_APP_REDIRECT_URI || null)
    }),
  ],
};
