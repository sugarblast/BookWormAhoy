# Sample books: sources and licences

These ten ebooks are what Bookworm's "Sample books" button (Add books, or the empty shelf) copies into the visitor's browser. They ship with the site so a first visit has something to open. One famous book (Frankenstein) goes on the main shelf; the other nine are sorted into four genre folders. The list the app uses is `src/lib/samples.js`; `node scripts/check-sample-books.mjs` checks that it matches the files here.

## The ten books

| File | Shelf | Title | Author | First published | Text: author died | Cover painting | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| frankenstein.epub | Main shelf | Frankenstein; or, The Modern Prometheus | Mary Shelley | 1818 (text: 1831 edition) | 1851 | Portrait of Adam, Giuseppe Arcimboldo (d. 1593) | 0.7 MB |
| the-adventures-of-sherlock-holmes.epub | Mystery & Detective | The Adventures of Sherlock Holmes | Arthur Conan Doyle | 1892 | 1930 | Music, Thomas Eakins (d. 1916) | 1.5 MB |
| the-moonstone.epub | Mystery & Detective | The Moonstone | Wilkie Collins | 1868 | 1889 | Study for "Portrait of an Indian", Anne-Louis Girodet (d. 1824) | 1.3 MB |
| the-time-machine.epub | Science Fiction | The Time Machine | H. G. Wells | 1895 | 1946 | The Black Marble Clock, Paul Cezanne (d. 1906) | 0.5 MB |
| flatland.epub | Science Fiction | Flatland | Edwin A. Abbott | 1884 | 1926 | Rotterdam, Edward Wadsworth (d. 1949) | 0.9 MB |
| dracula.epub | Gothic & Horror | Dracula | Bram Stoker | 1897 | 1912 | Italian Landscape of Ruins in the Moonlight, Joseph Magnus Staeck (d. 1868) | 0.6 MB |
| dr-jekyll-and-mr-hyde.epub | Gothic & Horror | The Strange Case of Dr. Jekyll and Mr. Hyde | Robert Louis Stevenson | 1886 | 1894 | Double Portrait of Marees and Lenbach, Hans von Marees (d. 1887) | 0.3 MB |
| the-call-of-the-wild.epub | Adventure & Fantasy | The Call of the Wild | Jack London | 1903 | 1916 | Winternight, Alfred Kowalski (d. 1915) | 1.3 MB |
| the-wonderful-wizard-of-oz.epub | Adventure & Fantasy | The Wonderful Wizard of Oz | L. Frank Baum | 1900 | 1919 | Heroic Landscape with Rainbow, Joseph Anton Koch (d. 1839) | 0.6 MB |
| around-the-world-in-eighty-days.epub | Adventure & Fantasy | Around the World in Eighty Days | Jules Verne (translated by George Makepeace Towle, 1874) | 1873 (English 1874) | Verne 1905, Towle 1893 | Train on the Way, Isaac Levitan (d. 1900) | 1.3 MB |

Total: 9.0 MB.

## Why these are legal to use

1. **Public domain in the United States.** Every text was first published between 1818 and 1903, long before the cutoff (works published before 1931 are in the US public domain in 2026).
2. **Also public domain in "life plus 70 years" countries** (the UK, the EU and most others). Every author, and the one translator, died before 1955, and so did the painters of the cover pictures. (Cover paintings and illustrations were checked for this on purpose: a cover painted by someone who died after 1955 can still be protected in those countries.)
3. **Standard Ebooks dedicates its own work to the public domain.** The formatting, typography and cover design are released under the CC0 1.0 Universal Public Domain Dedication (https://creativecommons.org/publicdomain/zero/1.0/). Each file also carries its own "Uncopyright" page saying so. Standard Ebooks describes its texts as "thought to be in the public domain in the United States".
4. Standard Ebooks builds its books from Project Gutenberg transcriptions and Internet Archive or HathiTrust scans; those sources are listed inside each file (Colophon page).

**Limits to know about (not legal advice):**

- Some countries use a longer term than life plus 70 (for example Mexico, life plus 100). Doyle (d. 1930), Wells (d. 1946) and Abbott (d. 1926) would still be protected there. Offering US public-domain works from a US-hosted site is the same practice Project Gutenberg follows, but if that matters, check with a lawyer or swap in an older author.
- Standard Ebooks only claims United States public domain for its texts, so the wording above is theirs, not a worldwide guarantee.
- The death years of authors and painters come from general knowledge together with the credits in each file's Colophon, and were not looked up one by one. Spot-check any you care about.
- Nothing here is only "free to read" (such as many modern or CC-BY-NC books): these are plainly public domain, and none has DRM.

## How the files were made

The build machine could not reach standardebooks.org, so these files were not downloaded with its button. Each was packed from the book's public source files in Standard Ebooks' own GitHub repository (the exact commit is below) into the EPUB format: the `mimetype` file first and uncompressed, then the rest. The text, images and cover are the same as in the official file. The official download is built by their own tool and may differ in small technical details. To use the official files instead, download them from the book pages below and save them here under the same names (then update the size in `src/lib/samples.js` and the SHA-256 below).

## Where each book comes from

| File | Book page (official downloads) | Source files used | Commit | SHA-256 of the file in this folder |
| --- | --- | --- | --- | --- |
| frankenstein.epub | https://standardebooks.org/ebooks/mary-shelley/frankenstein | https://github.com/standardebooks/mary-shelley_frankenstein | `9566fb298e` | `b9d3556423579dcccf4b682a30999f47331cbd9ab14bd2aaaeea53e60bca3791` |
| the-adventures-of-sherlock-holmes.epub | https://standardebooks.org/ebooks/arthur-conan-doyle/the-adventures-of-sherlock-holmes | https://github.com/standardebooks/arthur-conan-doyle_the-adventures-of-sherlock-holmes | `dff50e0e65` | `db9c3dd5b35406a7dae801f134e4235414169037fcd0ad365600a35f0b92a303` |
| the-moonstone.epub | https://standardebooks.org/ebooks/wilkie-collins/the-moonstone | https://github.com/standardebooks/wilkie-collins_the-moonstone | `44d6c0b08f` | `7f4dc9b248b741e66df70e37b6d228abcf3b252f92124982de60c8f8b312d146` |
| the-time-machine.epub | https://standardebooks.org/ebooks/h-g-wells/the-time-machine | https://github.com/standardebooks/h-g-wells_the-time-machine | `fbd98543d4` | `687045f8df38a67b7d47d81bbe3f122be89c76e4d7237046f671ced3dd27e491` |
| flatland.epub | https://standardebooks.org/ebooks/edwin-a-abbott/flatland | https://github.com/standardebooks/edwin-a-abbott_flatland | `e72b28bff9` | `8eac06c179423135479bc6f0e504724cd5463cb0ca32c99ae26179eaddfc9aae` |
| dracula.epub | https://standardebooks.org/ebooks/bram-stoker/dracula | https://github.com/standardebooks/bram-stoker_dracula | `56fe98b00b` | `4c92103781a43241c2bf87823bb0101c8726b1568cb8bc48565618382979bd1d` |
| dr-jekyll-and-mr-hyde.epub | https://standardebooks.org/ebooks/robert-louis-stevenson/the-strange-case-of-dr-jekyll-and-mr-hyde | https://github.com/standardebooks/robert-louis-stevenson_the-strange-case-of-dr-jekyll-and-mr-hyde | `5f08816a0c` | `271689c34243ab7f420dd079b96285f8f4ddfb284b6e7db7449fd3ef3ab08d6d` |
| the-call-of-the-wild.epub | https://standardebooks.org/ebooks/jack-london/the-call-of-the-wild | https://github.com/standardebooks/jack-london_the-call-of-the-wild | `062b5dcb1a` | `b2a8593ab1f7c6cbf1cf8ad1d54eb4fc684c1f82cd03bc99b1f5d69c2e525d1b` |
| the-wonderful-wizard-of-oz.epub | https://standardebooks.org/ebooks/l-frank-baum/the-wonderful-wizard-of-oz | https://github.com/standardebooks/l-frank-baum_the-wonderful-wizard-of-oz | `d32d58737c` | `23faf9e5053387b2134286cd0a8f11eb2035d00a93868e7714b295f57025a9a7` |
| around-the-world-in-eighty-days.epub | https://standardebooks.org/ebooks/jules-verne/around-the-world-in-eighty-days/george-makepeace-towle | https://github.com/standardebooks/jules-verne_around-the-world-in-eighty-days_george-makepeace-towle | `c52a318967` | `3125291b9df8fca57c69f957a8aa10479d59ac5b1792c8c0cdd0467809ad5c85` |

## Credit

Nothing here requires credit (public domain and CC0). Bookworm adds "Free public-domain editions from Standard Ebooks." when the books are added, which is polite and gives readers a place to find more.
