import Head from '@docusaurus/Head';
import SearchPage from '@theme-original/SearchPage';

// The search plugin marks /search as `noindex`, but every page of this site
// (including this one, which is listed in sitemap.xml) should be indexable.
// Rendered after the original page, and with the same `property` attribute, so
// that this tag replaces the plugin's instead of being added next to it.
export default function SearchPageWrapper(props) {
  return (
    <>
      <SearchPage {...props} />
      <Head>
        <meta property="robots" content="index, follow" />
      </Head>
    </>
  );
}
