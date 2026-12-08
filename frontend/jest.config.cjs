module.exports = {
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/src/setupTests.js"],
  testMatch: ["<rootDir>/src/**/*.test.[jt]s?(x)"],
  moduleNameMapper: {
    "\\.(css|less|sass|scss)$": "<rootDir>/test/styleMock.cjs",
    "\\.(png|jpe?g|gif|webp|svg)$": "<rootDir>/test/fileMock.cjs",
    "^@/(.*)$": "<rootDir>/src/$1",
    "^react-router-dom$": "<rootDir>/node_modules/react-router-dom/dist/index.js",
    "^react-router/dom$": "<rootDir>/node_modules/react-router/dist/development/dom-export.js",
    "^react-router$": "<rootDir>/node_modules/react-router/dist/development/index.js",
  },
  transform: { "^.+\\.[jt]sx?$": "babel-jest" },
};
