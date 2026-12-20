# nvm bootstrap provenance

nvm v0.40.3, commit 977563e97ddc66facf3a8e31c6cff01d236f09bd
(annotated tag object d025499c7f5466d0dc0a324dc98eab72cce8377d).
Source: https://github.com/nvm-sh/nvm/blob/977563e97ddc66facf3a8e31c6cff01d236f09bd/install.sh

The bootstrap and MIT license were copied from the locally installed nvm Git
object at this commit. nvm-install.sh checks the bootstrap SHA-256 before execution
and pins its script-mode component downloads to the same commit. Update the
version, commit, source file, license and checksum together after review.
Record the COMMIT (`git ls-remote … refs/tags/vX^{}`), never the tag object:
raw.githubusercontent.com answers 404 for a tag-object SHA.
