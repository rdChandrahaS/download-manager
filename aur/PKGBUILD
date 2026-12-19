# Maintainer: Rajdeep Debnath <your-email@example.com>
pkgname=download-manager-bin
pkgver=4.0.1
pkgrel=1
pkgdesc="High-speed multi-connection download manager with browser integration and playlist support"
arch=('x86_64')
url="https://rdchandrahas.github.io/download-manager/"
license=('MIT')
depends=('webkit2gtk-4.1' 'gtk3' 'libayatana-appindicator' 'ffmpeg' 'openssl')
provides=('download-manager')
conflicts=('download-manager')
options=('!strip')
source=("${pkgname}-${pkgver}.deb::https://github.com/rdChandrahaS/download-manager/releases/download/v${pkgver}/<exact-deb-filename>")
sha256sums=('<sha256>')

package() {
  bsdtar -xf "${srcdir}/data.tar."* -C "${pkgdir}/"
}
