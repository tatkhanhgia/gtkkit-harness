# harness-kit

Bộ cài **harness cho agent lập trình** (Claude Code, Codex, OpenCode) vào một dự án
bất kỳ. Bạn chọn module trong giao diện terminal (TUI); kit chỉ ép cài phần lõi, mọi
thứ khác là tuỳ chọn. Nội dung đã viết lại ở dạng trung tính, không gắn với dự án nguồn.

Yêu cầu để chạy kit: Node ≥ 20.12, git. Dự án đích không cần Node trừ khi bạn chọn
module có script (cột "Cần ở dự án đích" bên dưới); kit không bao giờ tự tạo
`package.json`.

## Thử ngay (một lệnh)

Từ thư mục kit, sau `npm install`:

```bash
mkdir -p .tmp-smoke/demo && git -C .tmp-smoke/demo init -q && node src/cli.mjs install --dir .tmp-smoke/demo
```

Mũi tên lên/xuống để di chuyển, phím cách để chọn, Enter để cài. Xem kết quả bằng
`node src/cli.mjs doctor --dir .tmp-smoke/demo`. `.tmp-smoke/` đã nằm trong
`.gitignore`.

## Máy mới (chưa có gì)

Ba bước, làm một lần:

1. **Cài Node 24 LTS** từ <https://nodejs.org> (`npm` và `npx` đi kèm Node). Kiểm:
   `node --version`, `npx --version`.
2. **Cài git.** macOS: `xcode-select --install`; hệ khác:
   <https://git-scm.com/downloads>. Kiểm: `git --version`.
3. **Đăng nhập GitHub cho git.** Repo `giatk-organization/gtkkit-harness` là private:
   tài khoản GitHub của bạn phải được cấp quyền đọc, và git trên máy phải đăng nhập
   được bằng tài khoản đó. Chọn một cách:
   - HTTPS với [GitHub CLI](https://cli.github.com): `gh auth login`, chọn HTTPS và
     đồng ý dùng đăng nhập này cho git (hoặc chạy thêm `gh auth setup-git`). Kiểm:
     `git ls-remote https://github.com/giatk-organization/gtkkit-harness.git`;
   - SSH key đã thêm vào tài khoản GitHub (npm tự thử SSH khi HTTPS không được). Kiểm:
     `git ls-remote ssh://git@github.com/giatk-organization/gtkkit-harness.git`.

   Lệnh kiểm in ra danh sách ref là đạt.

Xong ba bước thì chạy lệnh ở mục ngay dưới.

## Cài thẳng từ GitHub (một lệnh)

Chạy trong thư mục gốc của dự án; không cần clone kit hay thêm gì vào `package.json`:

```bash
npx --yes --package=git+https://github.com/giatk-organization/gtkkit-harness.git harness-kit install
```

Cần Node ≥ 20.12, git trong `PATH` và quyền đọc repo private (npm tải kit bằng git
với đăng nhập git của bạn) — máy chưa có thì làm ba bước ở "Máy mới" phía trên.

`--yes` chỉ để npx khỏi hỏi trước khi tải kit; `install` vẫn mở TUI. Thay `install`
bằng `doctor`, `update`, `uninstall`… để chạy lệnh khác (bảng "Lệnh" bên dưới). Chỗ
kit in `harness-kit update` nghĩa là chạy lại lệnh trên với `update` thay cho
`install`.

### Lệnh không chạy?

| Bạn thấy | Nghĩa là | Cách sửa |
|---|---|---|
| `command not found: npx`, hoặc `env: node: No such file or directory` | Chưa có Node, hoặc `node` không nằm trong `PATH` | Bước 1 |
| `harness-kit needs Node 20.12.0 or newer and this is Node …` | Node quá cũ | Bước 1 |
| `npm error syscall spawn git` | Chưa có git | Bước 2 |
| **Không in gì cả**, quay về dấu nhắc (`echo $?` ra `128`) | git không tải được repo, thường do chưa có quyền hoặc chưa đăng nhập; `npx` nuốt mất lỗi của git | Bước 3 |

Với trường hợp im lặng, xem lỗi thật bằng lệnh sau (không ghi file nào vào dự án):

```bash
npm pack --dry-run git+https://github.com/giatk-organization/gtkkit-harness.git
```

Nó in `npm error An unknown git error occurred` kèm dòng của git, ví dụ
`Permission denied (publickey)` hay `Could not read from remote repository`.

## Cài vào dự án thật (từ file gói)

```bash
npm pack                                   # tạo harness-kit-2.0.0.tgz
cd /path/to/project
npm install --save-dev /path/to/harness-kit-2.0.0.tgz
npx harness-kit install                    # mở TUI
```

Không có terminal tương tác (CI, script) thì phải chọn sẵn, nếu không lệnh thoát mã 2:

```bash
npx harness-kit install --preset recommended --yes
npx harness-kit install --modules claude-code,runtime-hooks --yes
npx harness-kit install --config harness.json --yes   # {"modules": ["codex"]}
npx harness-kit install --modules "" --yes            # chỉ phần lõi
npx harness-kit install --modules archunit-java --param archunit-java.rootPackage=com.acme.app --yes
```

Module có tham số (hiện chỉ `archunit-java.rootPackage`) hỏi giá trị trong TUI, hoặc
nhận qua `--param <module>.<tên>=<giá trị>` hay `"params"` trong file `--config`.
Giá trị được ghi vào manifest; muốn đổi thì sửa file seeded hoặc gỡ rồi thêm lại module.
`archunit-java.rootPackage` được đoán từ `src/main/java` (đi xuống khi thư mục chỉ có
một thư mục con và không có file `.java`) rồi điền sẵn trong TUI; cài in
`note: archunit-java.rootPackage = "…", found in src/main/java`. `--param` vẫn thắng.

## Module

"Kiểm thật bằng gì" nói đúng thứ chặn được và chỗ lọt; module chỉ có văn bản ghi
"text only" — kit không hứa kiểm thứ không có công cụ nào kiểm.

| Module | Kiểm thật bằng gì | Cần ở dự án đích |
|---|---|---|
| `core` (bắt buộc) | Chỉ là văn bản: bộ nhớ dự án `docs/ai-memory/`, luật comment, an toàn git, sổ nợ kỹ thuật, thư mục skill dùng chung `.agents/skills/`, khối khởi động trong `AGENTS.md`. | — |
| `claude-code` | Chỉ là văn bản: khối `CLAUDE.md` nạp `AGENTS.md`, link skill vào `.claude/skills/`. | — |
| `codex` | Chỉ là văn bản: link skill vào `.codex/skills/`. | — |
| `opencode` | Chỉ là văn bản: thêm `.agents/skills` vào `skills` của `opencode.json`. | — |
| `runtime-hooks` | Hook PreToolUse chặn lệnh git phá huỷ (force push, push lên main/master, `reset --hard`, `push --prune`, xoá `main`/`master`/`dev` hay tag phiên bản `vX.Y.Z` trên remote, `pull --no-ff`/`--no-rebase`…) trong Claude Code và Codex. Đọc chữ của lệnh nên script/alias lọt qua được. | Node |
| `drift-lint` | Lint `.harness/scripts/harness-lint.mjs` + workflow GitHub Actions: link skill hỏng, front matter skill sai, link hỏng trong `docs/ai-memory/`, mục nợ kỹ thuật thiếu trường. | Node (CI tự cài) |
| `rules-coding-principles` | Chỉ là văn bản: SOLID, DRY, KISS, YAGNI và các anti-pattern chúng ngăn. Trước đây nằm trong `core`; bản đã cài chạy `update` vẫn giữ (xem dưới). | — |
| `rules-clean-architecture` | Chỉ là văn bản: quy tắc phụ thuộc hướng vào trong, tầng, port/adapter, ranh giới module. | — |
| `rules-gof` | Chỉ là văn bản: khi nào một design pattern (GoF) đáng dùng, khi nào chỉ thêm lớp vòng. Độc lập với `rules-clean-architecture`. | — |
| `ratchet` | Workflow GitHub Actions làm đỏ PR khi một baseline đăng ký trong `.harness/ratchet.json` thêm dòng, hoặc bị gỡ khỏi danh sách, mà người duyệt chưa gắn nhãn `harness-ratchet-approved`. Người duyệt là danh sách `approvers` trên nhánh gốc (PR không tự thêm mình được), không có danh sách thì là chủ repo. Hook chặn agent gắn nhãn qua lệnh shell (`gh`, `curl`…). Chỉ chặn merge khi bạn đặt check này là bắt buộc; PR sửa được chính script kiểm. | Node |
| `archunit-java` | Test ArchUnit: `domain`, `application`/`usecase` không phụ thuộc ra ngoài; các gói cấp một không vòng. Vi phạm cũ được đóng băng vào kho, kho nằm trong `ratchet` nên chỉ được co. Tham số `rootPackage`. | JDK + hai dependency test bạn tự thêm (kit không sửa file build; thiếu thì test không biên dịch) |
| `tech-debt` | Lint `.harness/scripts/debt-lint.mjs` + workflow: baseline có nội dung phải trỏ (`debt`) tới mục nợ đang mở; mục đã đóng phải ghi số PR. | Node (CI tự cài) |
| `commitlint` | Hook `commit-msg` (husky + commitlint) từ chối message không theo Conventional Commits. Chỉ chạy sau `npm install`; `--no-verify` bỏ qua được; CI không kiểm. | `package.json`, Node ≥ 22.12 |
| `git-tools` | `.harness/bin/wt.mjs` (tạo/liệt kê/dọn worktree, từ chối dọn worktree bẩn), `next-version.mjs` (SemVer kế tiếp từ commit), quy tắc release (văn bản), hook chặn công cụ sửa file ghi sang worktree khác (lệnh shell không bị kiểm). | Node |
| `gitnexus` | Cài xong là có index: kit chạy `npx -y gitnexus@1.6.12 analyze <dự án> --index-only` (từ một thư mục tạm rỗng, để `.npmrc`/`node_modules` của dự án không đổi được thứ `npx` chạy) sau khi ghi file, `update` dựng lại index. Skill hỏi đồ thị code trước khi sửa (văn bản) + hook chặn `gitnexus analyze` dạng ghi đè skill/AGENTS.md; đăng ký MCP cho Claude Code, Codex/OpenCode dùng CLI. **Kit tải và chạy GitNexus — phần mềm bên thứ ba, giấy phép PolyForm Noncommercial 1.0.0** — tự kiểm cách bạn dùng có được phép không. | Node ^22.18 hoặc ≥ 24.11, `npx`, mạng lúc cài |
| `anti-patterns` | Sổ lỗi lặp lại (seeded) + script nhắc các mục khớp file vừa đổi. Chỉ nhắc, luôn thoát 0. | Node |
| `comment-lint` | Cảnh báo comment rác trong dòng vừa thêm (code bị comment, đánh dấu fold, nhắc kế hoạch, kể lại thay đổi). Chỉ cảnh báo; `--strict` mới làm đỏ. | Node |

Module tuỳ chọn được chia nhóm, cả trong TUI lẫn `npx harness-kit list`:

| Nhóm | Module |
|---|---|
| AI agent adapters | `claude-code`, `codex`, `opencode` |
| Coding methodology | `rules-coding-principles`, `rules-clean-architecture`, `rules-gof` |
| Git safety and workflow | `runtime-hooks`, `commitlint`, `git-tools` |
| Lint and CI checks | `drift-lint`, `comment-lint`, `tech-debt`, `anti-patterns`, `ratchet`, `archunit-java` |
| Tools and MCP servers | `gitnexus` |

Trong TUI: phím cách trên tên nhóm chọn hoặc bỏ cả nhóm, trên một module thì chỉ
module đó; Enter xác nhận. Màn "Plan" có "Go back and change the selection" để quay
lại với đúng các ô đã tick.

Preset: `minimal` = chỉ lõi; `recommended` = lõi + `claude-code`, `codex`, `opencode`,
`runtime-hooks`, `drift-lint`, `rules-coding-principles` (trước đây mọi bản cài đều có
nguyên tắc code qua lõi, nên lối mặc định vẫn có); `all` = mọi module (gồm cả
`archunit-java` — chỉ hợp với dự án Java).

**Nguyên tắc code tách khỏi lõi.** Bản cài bằng kit cũ có
`docs/ai-memory/CODING_PRINCIPLES.md` trong lõi. Chạy `update` bằng kit mới: file giữ
nguyên, manifest ghi nó thuộc `rules-coding-principles`, kit in
`note: kit content moved into module rules-coding-principles, kept installed`. Không
muốn giữ thì `remove rules-coding-principles`. `install --modules …` vẫn là đúng tập đã
chọn: bỏ sót module này thì file bị gỡ và lệnh in một dòng nhắc. File đã sửa tay thì
kit dừng như mọi drift khác, không ghi gì.

**Skill chỉ có một bản gốc** ở `.agents/skills/<tên>/`. `.claude/skills/` và
`.codex/skills/` chứa symlink tương đối trỏ về đó, nên sửa một chỗ là mọi harness thấy.
Trên Windows cần bật symlink (Developer Mode, `git config core.symlinks true`).

## Lệnh

| Lệnh | Tác dụng |
|---|---|
| `install` (`init`) | Cài lõi + module đã chọn. Chạy lại không ghi thêm gì. |
| `add <id>…` | Thêm module vào bản đã cài. |
| `remove <id>…` | Gỡ module; từ chối nếu module khác còn cần nó. Không gỡ được lõi. Module phụ thuộc mà `add` tự kéo vào thì ở lại (gỡ `archunit-java` vẫn còn `ratchet`); muốn bỏ thì `remove` nó riêng. |
| `update` | Khôi phục file kit bị thiếu, link hỏng, giá trị JSON bị mất; áp nội dung kit mới; dựng lại index GitNexus do kit dựng. |
| `doctor` | Chỉ đọc. Báo đúng file/link bị sửa, hỏng hoặc thiếu. |
| `uninstall` | Gỡ mọi thứ kit ghi; giữ nguyên nội dung của bạn. |
| `list` | Liệt kê module theo nhóm, đánh dấu module đã cài. |

Tuỳ chọn: `--dir <path>`, `--dry-run` (in kế hoạch, không ghi), `--yes`, `--help`,
`--version`. Mã thoát: `0` thành công · `1` bị từ chối hoặc phát hiện vấn đề · `2` sai cú pháp.

## Kit giữ gì, bạn giữ gì

- **File managed** (kit sở hữu): sửa tay là "drift". `doctor` báo FAIL kèm đường dẫn;
  `update`/`uninstall` từ chối trước khi ghi bất kỳ byte nào. Muốn giữ bản sửa thì
  chép ra chỗ khác, hoặc trả file về nguyên trạng.
- **File seeded** (bạn sở hữu): ghi một lần lúc cài, không bao giờ ghi đè hay xoá —
  ví dụ `docs/ai-memory/PROJECT.md`, `CONVENTIONS.md`, `TECH_DEBT.md`.
- **File hay link bạn đã có sẵn, giống hệt bản của kit** (ví dụ `.husky/commit-msg`):
  vẫn là của bạn. Kit ghi nhận nhưng không ghi đè, không xoá — kể cả khi `update`,
  `remove`, `uninstall`. Lúc cài in `note: <đường dẫn>: already in the project … kept
  as yours`; `doctor` in `WARN kept-yours: <đường dẫn>`. Bản cài từ kit cũ hơn đã
  nhận những file này là của kit thì vẫn như cũ: `uninstall` xoá chúng.
- **Khối marker** trong `AGENTS.md`/`CLAUDE.md`: nằm giữa
  `<!-- harness-kit:begin <id> -->` và `<!-- harness-kit:end <id> -->`; phần còn lại
  của file là của bạn.
- **File JSON của bạn** (`.claude/settings.json`, `.codex/hooks.json`, `package.json`,
  `opencode.json`, `.mcp.json`, `.harness/ratchet.json`): kit thêm giá trị của nó, ghi
  lại trong manifest, gỡ thì chỉ gỡ giá trị đó. Phần kit không đụng giữ nguyên từng
  byte (xuống dòng, thụt lề, thứ tự khoá, cách viết số). Phần kit thêm theo kiểu của
  chỗ nó chèn vào; `{ }` rỗng có thể thành `{}`. Gỡ trả lại đúng giá trị, không hứa
  đúng từng byte. Nếu không ghép được mà giữ nguyên byte, kit viết lại cả file (thụt
  lề cũ, nhưng mảng một dòng bị xuống dòng). File có comment (JSONC), BOM hay khoá
  trùng bị từ chối, không sửa.
- **Kit không bao giờ đè thứ bạn đã có.** Một khoá JSON đang giữ giá trị khác, hay một
  file khác nội dung nằm đúng chỗ kit cần ghi: lệnh dừng trước khi ghi byte nào và
  liệt kê hết từng chỗ — đường dẫn (`package.json › scripts › prepare`), giá trị đang
  có, giá trị module cần, cách xử lý (tự sửa hoặc chuyển file đi, hoặc bỏ chọn các
  module được nêu). Trong TUI, chọn "Yes" để quay lại màn chọn module. Riêng phiên bản
  `husky`/`commitlint` đã có trong `devDependencies` thì kit giữ nguyên, chỉ in
  `note: kept …`.
- Manifest ở `.harness/manifest.json` (checksum sha256 từng file).

Giới hạn đã biết:

- `CLAUDE.md` là symlink tới `AGENTS.md`, hoặc `.claude/skills` là symlink tới
  `.agents/skills`, thì kit từ chối cài (không ghi gì) — đổi thành file/thư mục thật
  rồi cài lại.
- File JSON được giữ nguyên byte ở phần kit không đụng, nhưng gỡ không hứa trả lại
  đúng từng byte (xem trên).
- Kit cần Node ≥ 20.12 để chạy; mới thử trên Node 24. Chưa thử trên Windows.
- Thiếu `git` trong `PATH` thì kit chỉ in `note:` rồi vẫn cài. Trên macOS chưa cài
  Command Line Tools, `/usr/bin/git` vẫn có đó nên kit không nhận ra — kiểm bằng
  `git --version`.
- Skill bạn tự thêm vào `.agents/skills/`: Codex 0.163 tự đọc `.agents/skills`; Claude
  Code cần link trong `.claude/skills/` (xem `.agents/README.md`).
- Hook chỉ đọc chữ của lệnh shell: script, alias, công cụ MCP và terminal của bạn
  không bị chặn. Workflow GitHub chưa chạy thật trên GitHub.
- Hook mới được kiểm ở mức script: đưa payload JSON vào stdin, đọc mã thoát. Chưa kiểm
  trong một phiên Claude Code hay Codex thật. Chưa xác nhận OpenCode thật sự nạp skill
  qua mục `skills` trong `opencode.json`.
- `remove commitlint` và `uninstall` chỉ gỡ thứ kit ghi. Thứ `npm install` tạo ra thì
  ở lại: `.husky/_`, `git config core.hooksPath`, `node_modules`, các mục trong
  lock file. Dọn bằng:

  ```bash
  git config --unset core.hooksPath && rm -rf .husky/_
  npm install    # bỏ husky/commitlint khỏi node_modules và lock file
  ```
- `gitnexus`: index ở `.gitnexus/`, GitNexus tự giữ nó ngoài commit (`.gitnexus/.gitignore`,
  một dòng trong `.git/info/exclude`) và ghi dự án vào `~/.gitnexus/registry.json`. Chạy
  index lỗi (mất mạng, Node không hợp, thiếu `npx`) thì file vẫn cài xong, lệnh in
  `! FAILED` và thoát `1`; chạy lại `update` để dựng index. Node không hợp hay thiếu
  `npx` thì kế hoạch (`--dry-run`, TUI) đã báo bằng `note:` trước khi ghi file. Kit kiểm phiên bản của Node
  đang chạy kit, còn `npx` dùng `node` trên `PATH`. Không có gì tự làm mới index khi
  commit: chạy `update` (hoặc lệnh `analyze` ở trên). `.gitnexus` có sẵn trước khi cài
  là của bạn: kit không dựng lại, không xoá. Gỡ chỉ xoá index do kit dựng (qua
  `gitnexus remove`); dòng trong `.git/info/exclude` ở lại.
- Trên repo của organization, `ratchet` cần danh sách `approvers` trong `.harness/ratchet.json`
  ở nhánh gốc; chưa có thì không ai duyệt được (chủ repo là organization). PR thêm danh sách
  đầu tiên cũng không duyệt được bằng nhãn: admin merge vượt check, hoặc người có quyền đẩy
  thẳng commit đó lên nhánh gốc. Chi tiết: `docs/ai-memory/RATCHET.md` của module.

## Viết module mới

Hợp đồng định dạng: [`docs/module-format.md`](docs/module-format.md). Mỗi module là
một thư mục `modules/<id>/` với `module.json` và các thư mục `managed/`, `seeded/`,
`blocks/`. Biến môi trường `HARNESS_KIT_MODULES_DIR` trỏ kit sang thư mục module khác.

## Phát triển

```bash
npm install
npm test
```
