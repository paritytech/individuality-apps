// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";

export default [
  js.configs.recommended,
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: "module",
      },
      globals: {
        window: "readonly",
        document: "readonly",
        navigator: "readonly",
        localStorage: "readonly",
        crypto: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        TextEncoder: "readonly",
        TextDecoder: "readonly",
        fetch: "readonly",
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "no-undef": "off",
    },
  },
  // This package is the code both executables run - the app in a page, the
  // worker in a hidden WebView with no DOM. A React or app import here
  // is not a style question: it either fails the worker build or drags a UI
  // framework into a bundle the host loads on every boot. Hooks and
  // components that read this code live in the app, next to the screens
  // that render them.
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react-dom", "react-dom/*", "react/*", "@tanstack/*"],
              message:
                "shared is framework-free: React and react-query belong in the app package.",
            },
            {
              group: ["@app/*", "@app/**", "@features/*", "@features/**", "@shared/*", "@shared/**"],
              message:
                "shared may not reach back into the app; import siblings as @humanity/shared/<dir>/<file>.ts.",
            },
          ],
        },
      ],
    },
  },
  // The card looks stand alone: what a card looks like, its geometry and its
  // renderers, which the Pocket card, the worker and the app all draw from.
  // They depend on it, never the reverse, so it imports nothing of theirs
  // (the renderer vocabulary aside, whose types the flat card is made of).
  // This repeats the rule above, which a later block replaces for its files.
  {
    files: ["src/card-looks/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react-dom", "react-dom/*", "react/*", "@tanstack/*"],
              message:
                "shared is framework-free: React and react-query belong in the app package.",
            },
            {
              group: ["@app/*", "@app/**", "@features/*", "@features/**", "@shared/*", "@shared/**"],
              message:
                "shared may not reach back into the app; import siblings as @humanity/shared/<dir>/<file>.ts.",
            },
            {
              group: ["@humanity/shared/*", "!@humanity/shared/card-looks", "!@humanity/shared/renderer", "../*", "../**"],
              message:
                "card-looks stands alone: the Pocket card, the worker and the app import it, never the reverse (card-looks/README.md).",
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ["node_modules/**", ".papi/**", "**/*.js", "**/*.mjs", "**/*.cjs"],
  },
];
