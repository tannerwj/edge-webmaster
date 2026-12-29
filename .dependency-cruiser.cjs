const base = require("@tjohnson/abacus/configs/dependency-cruiser.cjs");

module.exports = {
  ...base,
  options: {
    ...base.options,
    builtInModules: { add: ["cloudflare:workers"] },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["workerd", "worker", "browser", "import", "default"],
    },
  },
};
