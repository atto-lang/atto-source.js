// Shared core modules admitted by the closed compile-time linker. The CLI
// verifies the pinned source bytes before parsing; the browser API receives
// trusted source bytes from its caller. Flat units are placed in a module
// envelope for qualified calls without modifying the vendored source.
const entries = [
  ['cmp', false, '1b3e3fcc85d2abf34c0cf0402b617959e3367ef34bfa82baba76e2a9a70e11a5'],
  ['arena_plan', true, '74cbe82db70897cf6cd3194fdf681d7a2ca3dbdfe3e56355c37930daeb4d9284'],
  ['capacity_plan', true, '71f955ad9dac19614bbb65c10334c6076eb5a1bb169e6f25abe2bfcd35e9b33c'],
  ['html_text_width_v1', false, '5269bef3fc9214df54da131d68ca681ec1f531f0aeb4c4d0eb56d4d1ee5d0459'],
  ['u32_endian', true, '68c318400ae3d94689ae81d0fd6bf0e29f54990def2ddd859732a2fd9825090c'],
  ['size_math', true, 'd180c7c46fa169a2954f49654730fcbfb62044a594e543e4ec33052391e606e5'],
  ['aligned', false, '9b3dad9a2901079e897d0c875524baa99c42d50e6c4a2565eccdbe7e3bd4e67b'],
  ['integer', false, '3b291a26d21851571e3a24ab124fc22c1a7795b8aa04201ceec35cf17a91e708']
];
const units = new Map(entries.map(([name, flat, sha256]) =>
  [name, Object.freeze({name, flat, sha256})]));

export function bundledCoreUnit(name) {
  return units.get(name) ?? null;
}

export function coreModuleSource(source, name) {
  return bundledCoreUnit(name)?.flat
    ? `define module ${name} as\n${source}\nend\n`
    : source;
}
