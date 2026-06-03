// semgrep --test 夹具：sdl-custom.yml 的 Go 规则
package main

import (
	"database/sql"
	"net/http"
	"os/exec"
	"strconv"
)

// ── sdl-sqli-go-tainted-critical ──────────────────────────────────
func sqliVulnerable(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	name := r.FormValue("name")
	query := "SELECT * FROM users WHERE name = '" + name + "'"
	// ruleid: sdl-sqli-go-tainted-critical
	db.Query(query)
}

func sqliSafeParameterized(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	name := r.FormValue("name")
	// ok: sdl-sqli-go-tainted-critical
	db.Query("SELECT * FROM users WHERE name = ?", name)
}

func sqliSafeIntCast(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	id, _ := strconv.Atoi(r.FormValue("id"))
	// ok: sdl-sqli-go-tainted-critical
	db.Query("SELECT * FROM users WHERE id = ?", id)
}

// ── sdl-rce-go-exec-tainted-critical ──────────────────────────────
func rceVulnerable(w http.ResponseWriter, r *http.Request) {
	cmd := r.FormValue("cmd")
	// ruleid: sdl-rce-go-exec-tainted-critical
	exec.Command(cmd, "arg1").Run()
}

func rceSafeFixed() {
	// ok: sdl-rce-go-exec-tainted-critical
	exec.Command("ls", "-la").Run()
}
