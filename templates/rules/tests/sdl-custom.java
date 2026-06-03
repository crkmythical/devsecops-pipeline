// semgrep --test 夹具：sdl-custom.yml 的 Java 规则
// ruleid: 标注 = 期望命中；ok: 标注 = 期望不命中（误报回归）
import java.sql.Connection;
import java.sql.Statement;
import java.sql.PreparedStatement;
import javax.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

public class SdlCustomTest {

  // ── sdl-rce-spring-param-tainted-critical ───────────────────────
  // 未注解参数（Spring 自动绑定）→ Runtime.exec
  @GetMapping("/rce/exec")
  public String springUnannotatedExec(String cmd) throws Exception {
    Runtime run = Runtime.getRuntime();
    // ruleid: sdl-rce-spring-param-tainted-critical
    Process p = run.exec(cmd);
    return p.toString();
  }

  // 显式 @RequestParam → ProcessBuilder(sh -c + concat)
  @GetMapping("/rce/pb")
  public Process springAnnotatedProcessBuilder(@RequestParam String filepath) throws Exception {
    String[] cmdList = new String[]{"sh", "-c", "ls -la " + filepath};
    // ruleid: sdl-rce-spring-param-tainted-critical
    ProcessBuilder builder = new ProcessBuilder(cmdList);
    return builder.start();
  }

  // sec：固定参数，不接用户输入 → 不应命中
  @GetMapping("/rce/sec")
  public Process springSafeFixed() throws Exception {
    // ok: sdl-rce-spring-param-tainted-critical
    return new ProcessBuilder(new String[]{"ls", "-la", "/tmp"}).start();
  }

  // ── sdl-sqli-spring-param-tainted-critical ──────────────────────
  @GetMapping("/sqli/vuln")
  public void springSqli(@RequestParam String username, Connection con) throws Exception {
    String sql = "select * from users where username = '" + username + "'";
    Statement stmt = con.createStatement();
    // ruleid: sdl-sqli-spring-param-tainted-critical
    stmt.executeQuery(sql);
  }

  @GetMapping("/sqli/sec")
  public void springSqliSec(@RequestParam String username, Connection con) throws Exception {
    PreparedStatement ps = con.prepareStatement("select * from users where username = ?");
    ps.setString(1, username);
    // ok: sdl-sqli-spring-param-tainted-critical
    ps.executeQuery();
  }

  // ── sdl-sqli-java-tainted-critical (HttpServletRequest 源) ───────
  void sqliVulnerable(HttpServletRequest req, Connection conn) throws Exception {
    String id = req.getParameter("id");
    String sql = "SELECT * FROM users WHERE id = " + id;
    Statement stmt = conn.createStatement();
    // ruleid: sdl-sqli-java-tainted-critical
    stmt.executeQuery(sql);
  }

  void sqliSafeConstant(Connection conn) throws Exception {
    Statement stmt = conn.createStatement();
    // ok: sdl-sqli-java-tainted-critical
    stmt.executeQuery("SELECT * FROM users WHERE active = 1");
  }

  // ── sdl-rce-java-shell-wrap-critical ────────────────────────────
  void rceShellWrap(String userInput) throws Exception {
    Runtime r = Runtime.getRuntime();
    // ruleid: sdl-rce-java-shell-wrap-critical
    r.exec(new String[]{"/bin/sh", "-c", userInput});
  }

  void rceSafeFixedArgs() throws Exception {
    Runtime r = Runtime.getRuntime();
    // ok: sdl-rce-java-shell-wrap-critical
    r.exec(new String[]{"ls", "-la", "/tmp"});
  }
}
