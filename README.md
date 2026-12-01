# 推しスケ！ & 推しマド！

**YouTube 配信スケジュール管理 Web アプリ（個人開発）**

推しの配信予定をひとまとめに確認できる「推しスケ！」と、複数の配信を並べて同時視聴できる「推しマド！」のセットです。サーバーは持たず、GitHub Pages と Google のサービス（Apps Script / スプレッドシート）だけで動くので、維持費はかかりません。

| ドキュメント | 内容 |
| :--- | :--- |
| **README.md**（このファイル） | 概要、全体構成、セットアップ手順 |
| [USER_GUIDE.md](./docs/USER_GUIDE.md) | 画面操作・ショートカット・更新ルールのリファレンス |
| [統合仕様台帳.md](./docs/統合仕様台帳.md) | 設定値・API・キャッシュ・連携プロトコルなどの確定仕様 |

---

## 1. できること

- **配信スケジュールの一元管理**：監視対象チャンネルの「配信中」「配信予定」「メンバー限定枠」を、開始時間順またはチャンネル別に一覧できます。
- **見落としがちな枠の補完**：他チャンネルでのゲスト出演枠やメン限枠を、ブックマークレットでワンクリック登録できます。
- **チャンネルディレクトリ**：気になったチャンネルをタグ付きでストックし、メイン／サブの2階層タグで絞り込めます。
- **最大6窓の同時視聴（推しマド！）**：6種類のレイアウト（1窓+💬 を含む）、ソロ音声の切り替え（ライブチャットも自動で追従）、並列／タブ切替のライブチャット、枠ごとの再読み込み、URL による窓構成の保存・共有に対応します。
- **Chrome 拡張機能（任意）**：各窓の原寸スクリーンショット保存、高評価用ミニウィンドウの再利用、埋め込み待機画面の表示補正を行います。

## 2. 画面構成

| 画面 | ファイル | 役割 |
| :--- | :--- | :--- |
| ポータル | `index.html` | 入口。配信中・予定件数のサマリーと各画面へのリンク |
| 推しスケ！ | `oshisuke.html` | 配信スケジュール／チャンネル一覧の閲覧・絞り込み・検索 |
| 推しマド！ | `oshimado.html` | 最大6窓の同時視聴プレイヤー |
| 共通設定 | `config.js` | GAS の URL、キャッシュキー、更新間隔などの一元管理 |
| 規約ページ | `policy/privacy.html`・`policy/terms.html` | プライバシーポリシーと利用規約。ポータルからリンクし、Google の OAuth 同意画面にも登録 |

## 3. 全体構成

```mermaid
flowchart TD
    subgraph Browser["ブラウザ（GitHub Pages / Chrome）"]
        Cfg["config.js"]
        Portal["index.html"]
        Web["oshisuke.html"]
        Multi["oshimado.html"]
        Ext["Chrome 拡張機能 oshimado-ss（任意）"]
        BM["ブックマークレット（YouTube 上で実行）"]
    end

    subgraph Google["Google"]
        Owner["運営者の Google アカウント"]
        GCP["Google Cloud プロジェクト（OAuth 同意画面 / API 有効化）"]
        GAS["Google Apps Script（定期取得 / JSON API / 手動登録 API）"]
        Cache["CacheService"]
        Sheets["スプレッドシート（5シート）"]
    end

    YT_API["YouTube Data API v3"]
    YT_EMBED["YouTube 埋め込みプレイヤー / ライブチャット"]

    Cfg -.-> Portal
    Cfg -.-> Web
    Cfg -.-> Multi
    Portal --> Web
    Portal --> Multi
    Web <--> Multi

    GAS <--> Sheets
    GAS <--> Cache
    GAS -->|"定期トリガー（運営者の権限で実行）"| YT_API
    Owner -->|"初回に承認（OAuth）"| GAS
    GCP -.->|"スコープ・公開状態を管理"| GAS

    Portal -->|"?mode=summary"| GAS
    Web -->|"?mode=schedule / 全件"| GAS
    Multi -->|"?mode=lives"| GAS
    BM -->|"?mode=tags / POST"| GAS
    Multi --> YT_EMBED
    Multi <-->|postMessage| Ext
```

### 技術スタック

| レイヤー | 採用技術 | 役割 |
| :--- | :--- | :--- |
| フロントエンド | HTML / CSS / Vanilla JS（GitHub Pages） | 3画面。ビルド工程なし |
| バックエンド | Google Apps Script | YouTube Data API の定期取得、JSON API、手動登録の受付 |
| データベース | Google スプレッドシート（5シート） | 監視対象、配信キャッシュ、メン限手動枠、チャンネルディレクトリ、タグマスタ |
| キャッシュ | ブラウザ `localStorage` ／ GAS `CacheService` | 初期描画の高速化と API 負荷の軽減（3層構成） |
| 外部サービス | YouTube Data API v3 / IFrame Player API | 配信情報の取得、動画・チャットの埋め込み |
| 認証・権限 | Google OAuth 2.0 / Google Cloud プロジェクト | Apps Script の承認（運営者のみ）、OAuth 同意画面の管理 |
| 拡張機能 | Chrome 拡張機能（Manifest V3） | スクリーンショット、ミニウィンドウ制御、待機画面補正 |

### 認証と権限の考え方

- **閲覧者はログインが不要です**：Web アプリは「自分として実行・全員がアクセス」でデプロイするため、画面からの取得も、ブックマークレットからの登録も、運営者の権限で処理されます。閲覧者が Google の承認を求められることはありません。
- **OAuth 承認が必要なのは運営者だけです**：Apps Script を初めて実行するときと、トリガーを動かすときに、運営者自身の Google アカウントで承認します（スプレッドシート、YouTube Data API、外部サービスへの接続）。
- **Google Cloud プロジェクト**：Apps Script に紐付けたプロジェクトで、YouTube Data API を使えるようにし、OAuth 同意画面を管理します。個人用は、ユーザーの種類を「外部」、公開状態を「本番環境」（検証なし）にして運用します。「テスト」のままだと、承認が7日で切れて定期実行が止まります（[6-8](#6-8-oauth-同意画面を本番環境にする)）。
- **承認するのは運営者本人だけという前提です**：検証なしの本番環境は、この前提で使えます。ほかの人にスクリプトを承認してもらう使い方（配布）は、想定していません。

### 設計の考え方

- **主（配信スケジュール）と副（チャンネルディレクトリ）を分離**：厳選した監視対象だけを常時追跡し、気軽にストックしたチャンネルがスケジュール画面のノイズや API クォータを圧迫しないようにしています。
- **API クォータの節約**：`search.list`（100ユニット）は使わず、チャンネル ID の `UC` を `UU` に置き換えたアップロード一覧に対して `playlistItems.list`（1ユニット）で最新枠を取得します。動画再生とチャット表示は公式の埋め込みを使うため、クォータを消費しません。
- **3層キャッシュ**：ブラウザ `localStorage` → GAS `CacheService` → スプレッドシートの順に参照し、待たせずに初期描画します。
- **自動取得と手動補完のハイブリッド**：定期バッチで集めつつ、監視外のゲスト枠やメン限枠、新規チャンネルは、ブックマークレットから数秒で追加できます。

## 4. 規模の目安

| 項目 | 現在 | 想定上限 |
| :--- | :--- | :--- |
| 配信監視チャンネル | 22ch | 最大 40ch |
| チャンネルディレクトリ | 220ch | 約 300ch（登録上限 500 件） |

この規模での処理時間・API クォータ・キャッシュサイズの見立ては、[統合仕様台帳.md](./docs/統合仕様台帳.md) の「規模と性能の見立て・対策案」にまとめています。

## 5. 必要なもの

- Google アカウント（スプレッドシート、Apps Script、YouTube Data API、Google Cloud プロジェクトの利用）
- GitHub アカウント（GitHub Pages での公開）
- Chrome（拡張機能を使う場合は **Chrome 102 以上**。Edge など他の Chromium 系ブラウザは未検証です）

## 6. セットアップ手順

### 6-1. スプレッドシートを準備する

新規スプレッドシートを作成し、次の2つのシートを用意します。残りの `メン限手動枠`・`チャンネルディレクトリ`・`タグマスタ` は、初回実行時に自動で作られます。

| シート名 | 内容 |
| :--- | :--- |
| `配信監視一覧` | 1行目はヘッダー。2行目以降に、A列＝チャンネル ID（`UC...`）、B列＝タグ（カンマ区切り）、C列＝フィルター表示名（任意） |
| `配信キャッシュ` | 空のシートを作成（ヘッダーとデータは初回同期時に自動で書き込まれます） |

### 6-2. Google Apps Script を設定する

1. スプレッドシートの「拡張機能」→「Apps Script」を開き、バックエンドコード（`code.gs`）を貼り付けて保存します。
2. 左メニューの「サービス（＋）」から **YouTube Data API v3** を追加します。
3. 関数 `setupAdminToken` を実行し、実行ログに出力される**手動登録用の秘密トークン**を控えます（トークンは `ScriptProperties` のキー `ADMIN_SECRET_TOKEN` に保存されます。再発行したい場合は `rotateAdminToken` を実行します）。
4. 必要に応じて `initTagMasterSheet` を実行し、既存タグから `タグマスタ` シートを初期生成します。

### 6-3. Web アプリとしてデプロイする

1. 「デプロイ」→「新しいデプロイ」で、種類に **ウェブアプリ** を選びます。
   - 次のユーザーとして実行：**自分**
   - アクセスできるユーザー：**全員**（GitHub Pages とブックマークレットからのリクエストを受けるため）
2. 発行された URL（`https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`）を `config.js` の `GAS_URL` に設定します。
3. `config.js` と `index.html`・`oshisuke.html`・`oshimado.html` を、GitHub Pages の同じディレクトリに配置します。規約ページ（`policy/privacy.html`・`policy/terms.html`）は、`policy` フォルダに置きます。
4. 各 HTML には、`config.js` の読み込みに失敗したときのフォールバック値が入っています。`GAS_URL` を変えた場合は、その値も合わせて更新してください（詳細は[統合仕様台帳.md](./docs/統合仕様台帳.md) の「運用ルール」）。

### 6-4. 定期実行トリガーを設定する

トリガーはコード内では作成しません。Apps Script の「トリガー（時計アイコン）」から、次の2つを手動で設定します。

| 関数 | 種類 | 間隔 | 役割 |
| :--- | :--- | :--- | :--- |
| `updateLiveCache` | 時間主導型・分ベース | 15分おき | 配信予定・ライブ状態の同期 |
| `updateChannelDirectory` | 時間主導型・日付ベース | 1日1回 | ディレクトリの登録者数・アイコン・最新投稿日の更新 |

> **メモ**：OAuth 同意画面が「テスト」状態のままだと、承認が7日で失効し、これらのトリガーが止まります。個人で使う場合は、[6-8](#6-8-oauth-同意画面を本番環境にする) の手順で本番環境にしてください。

### 6-5. ブックマークレットを作成して登録する

ブックマークレットは、開発用ソース（`bookmarklet/oshisuke-bookmarklet.src.js`）に自分の秘密トークンを埋め込み、1行にまとめて作成します。トークンは `bookmarklet/secret.json` に書きます。このファイルは `.gitignore` で Git の管理外にしているので、コミットされません。作成には、Windows（標準の PowerShell 5.1 以上）が必要です。

1. `bookmarklet/oshisuke-bookmarklet.src.js` の `CFG.GAS_URL` を、6-3 の URL に書き換えます。
2. `bookmarklet/run-build.bat` をダブルクリックして実行します。初回は、`bookmarklet/secret.json` のテンプレートが作られて終了します。
3. `secret.json` の `TOKEN` を、6-2 で控えた秘密トークンに書き換えて保存します。
4. もう一度 `run-build.bat` を実行します。トークンが埋め込まれた、`javascript:` から始まる1行のコードが、クリップボードにコピーされます。
5. ブラウザのブックマークの URL 欄に、そのまま貼り付けて保存します。

ブックマークレットは外部ファイル（`config.js`）を読み込めないため、`GAS_URL` やトークンを変えたときは、ソースまたは `secret.json` を書き換えて `run-build.bat` で作り直し、ブックマークを更新する必要があります。使い方は [USER_GUIDE.md](./docs/USER_GUIDE.md) を参照してください。

### 6-6. Chrome 拡張機能を導入する（任意）

推しマド！の📷（原寸スクリーンショット）と👍（ミニウィンドウ）を使う場合のみ必要です。ストア公開ではなく、ローカルに読み込む形式なので、費用はかかりません。

1. このリポジトリの `extension` フォルダを、ローカルディスクに保存します。
   - Git を使う場合：リポジトリをクローンし、その中の `extension` フォルダを使います。
   - Git を使わない場合：GitHub のリポジトリのページで「Code」→「Download ZIP」を選んで、展開したフォルダの中の `extension` フォルダを使います。
   - 保存先は、仮想ドライブや同期フォルダではなく、ローカルストレージ上を推奨します。
2. `extension` フォルダの中に、`manifest.json`・`background.js`・`content.js` の3ファイルがあることを確認します。
3. 自分の GitHub Pages の URL に合わせて、次の**4か所**を書き換えます。
   | ファイル | 書き換える箇所 |
   | :--- | :--- |
   | `manifest.json` | `content_scripts` の2つ目の `matches`（`https://<USER>.github.io/<REPO>/oshimado.html*`） |
   | `background.js` | 定数 `OSHIMADO_ORIGIN` と `OSHIMADO_PAGE_PREFIX` |
   | `content.js` | 定数 `OSHIMADO_ORIGIN` |
4. Chrome で `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにします。
5. 「パッケージ化されていない拡張機能を読み込む」から、手順1で用意した `extension` フォルダを選択します。
6. 推しマド！を開いているタブは、再読み込みしてください。

要求する権限は `storage` のみです。拡張機能は、推しマド！のページ、YouTube の埋め込みプレイヤー（`youtube.com/embed/*`・`youtube-nocookie.com/embed/*`）、視聴ページ（`youtube.com/watch*`）でのみ動作します。

### 6-7. 動作確認

- `index.html` を開き、配信中・予定件数と最終更新日時が表示されること
- `index.html` から、プライバシーポリシーと利用規約のページが開けること
- `oshisuke.html` に配信スケジュールが表示されること（初回は、`updateLiveCache` を一度手動実行してからにしてください）
- 推しマド！で、📷・👍を押すと拡張機能が反応すること（導入した場合）

### 6-8. OAuth 同意画面を本番環境にする

Apps Script に紐付けた Google Cloud プロジェクトの「Google Auth Platform」で設定します。承認が7日で切れる問題を防ぐための手順です。先に、GitHub Pages に `index.html` と、`policy` フォルダ内の `privacy.html`・`terms.html` を公開しておいてください。

1. 「ブランディング」ページで、次を入力して保存します。
   | 項目 | 入力する内容 |
   | :--- | :--- |
   | アプリ名 | 任意（例：推しスケ！） |
   | ユーザーサポートメール | 自分のメールアドレス |
   | アプリのホームページ | `index.html` の公開 URL（アプリの説明と、プライバシーポリシーへのリンクが必要です） |
   | アプリのプライバシーポリシーのリンク | `policy/privacy.html` の公開 URL |
   | アプリの利用規約のリンク（任意） | `policy/terms.html` の公開 URL |
   | 承認済みドメイン | 上の URL のドメイン（`<USER>.github.io`） |
2. 「対象」ページで、ユーザーの種類が「外部」であることを確認し、「アプリを公開」を押して、公開状態を「本番環境」にします。
3. Apps Script のエディタで `updateLiveCache` を手動実行し、承認し直します。警告画面が出たら、「詳細」→「（アプリ名）に移動（安全ではないページ）」を選びます。権限が残っていて承認画面が出ないときは、[Google アカウントの権限の管理ページ](https://myaccount.google.com/permissions)でこのアプリのアクセス権を削除してから、もう一度実行してください。
4. 1〜2週間後に、トリガーが15分おきに動き続けていることを確認します。

検証（審査）は不要です。ただし、検証なしで使えるのは、承認するのが運営者本人だけの場合です。ほかの人にスクリプトを承認してもらう場合は、検証と、ユーザー数の上限（100人）への対応が必要になります。

## 7. ファイル構成

| ファイル | 役割 |
| :--- | :--- |
| `index.html` | ポータル画面 |
| `oshisuke.html` | 推しスケ！ |
| `apple-touch-icon.png` | 推しスケ！ iOS用アイコン |
| `oshimado.html` | 推しマド！ |
| `oshimado_icon-192.png` / `oshimado_icon-512.png` | 推しマド！ PWA用アイコン |
| `manifest.webmanifest` | 推しマド！ PWA用アイコン表示用マニフェスト |
| `policy/privacy.html` | プライバシーポリシー（Google の OAuth 同意画面にも登録） |
| `policy/terms.html` | 利用規約 |
| `config.js` | 共通設定（`window.OSHISUKE_CONFIG`） |
| `Code.gs` | Google Apps Script（バックエンド） |
| `bookmarklet/oshisuke-bookmarklet.src.js` | 手動登録用ブックマークレットの開発用ソース（トークンの部分はプレースホルダー） |
| `bookmarklet/build.ps1` / `bookmarklet/run-build.bat` | ソースにトークンを埋め込み、1行のブックマークレットにして、クリップボードへコピーするビルドスクリプト（`run-build.bat` から実行） |
| `bookmarklet/secret.json` | 自分の秘密トークンを書く、ローカル専用のファイル（初回のビルドで自動生成。Git の管理外） |
| `.gitignore` | Git の管理外にするファイルの指定（`bookmarklet/secret.json` など） |
| `manifest.json` / `background.js` / `content.js` | Chrome 拡張機能 `extension`（v1.3.3） |
| `README.md` / `USER_GUIDE.md` / `統合仕様台帳.md` | ドキュメント |

## 8. 注意事項

- **非公式のツールです**。YouTube および Google とは関係ありません。YouTube の利用規約と API の利用規約に従ってご利用ください。
- **Web アプリの URL を知っている人は、スケジュール表示用のデータを取得できます**。非公開にしたい情報はスプレッドシートに入れないでください。
- **秘密トークンは公開しないでください**。ブックマークレットに埋め込んだトークンは、ブラウザの同期機能で他の端末にも渡ります。トークンを書く `bookmarklet/secret.json` は、`.gitignore` で Git の管理外にしています。コミットしたり、他人に渡したりしないでください。誤って公開したときは、`rotateAdminToken` で再発行し、ブックマークレットを作り直してください。
- **Google の承認画面で「未確認のアプリ」と警告が出ます**。本アプリは、Google の検証を受けていない個人用のアプリとして運用しています。Apps Script を初めて実行するときなどに警告が出たら、「詳細」を開き、「（アプリ名）に移動（安全ではないページ）」を選んで進めてください。承認するのは、ご自身の Google アカウントで動かす、ご自身のスクリプトだけです。作者が、あなたの Google アカウントやデータにアクセスすることはありません。
- **YouTube 側の画面変更の影響を受けることがあります**。拡張機能の待機画面補正やミニウィンドウのチャット折りたたみは、YouTube の画面構造に依存しています。
- 個人開発のため、動作保証やサポートはありません。
- 2026/11/30現在 推しマド！の埋め込み枠ではメンバー限定動画を再生できません。(YouTube側の制御に由来するものと推測しています。)

## ~~9. ライセンス~~

~~リポジトリ直下の `LICENSE` ファイルを参照してください。~~
