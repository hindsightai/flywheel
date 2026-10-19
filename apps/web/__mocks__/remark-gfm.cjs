// Jest-only CommonJS stand-in for the ESM-only remark-gfm plugin; the stub renderer ignores plugins.
function remarkGfm() {
  return undefined;
}

module.exports = remarkGfm;
module.exports.default = remarkGfm;
