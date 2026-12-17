// Jest-only CommonJS stand-in: react-markdown 10 is ESM-only and next/jest does not transform it
// (see the phase 5 plan, "Library facts"). Renders the source so tests can assert on document bodies as text.
const React = require("react");

function ReactMarkdown({ children }) {
  return React.createElement("div", { "data-testid": "markdown" }, children);
}

module.exports = ReactMarkdown;
module.exports.default = ReactMarkdown;
