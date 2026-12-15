package httpapi

import (
	"net/http"
)

// handleSitemap lists the slugs of the public pages a crawler may index. It
// needs no session and leaves out anything not open to every visitor.
func (r *Router) handleSitemap(w http.ResponseWriter, req *http.Request) {
	if r.sitemap == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	entries, err := r.sitemap.Entries(req.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "sitemap_unavailable")
		return
	}
	setPublicCatalogCache(w)
	writeJSON(w, http.StatusOK, entries)
}
