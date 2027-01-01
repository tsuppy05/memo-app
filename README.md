# メモ

スマホ向けの自分専用メモ帳です。Chrome から「アプリをインストール」すると、ほかのアプリと同じように使えます。

- オフラインでも使える（つながったときに自動で同期）
- Google アカウントでログインすると、ほかの端末と同期
- Android の「共有」からテキスト・URL・画像をメモにできる

## ファイル

| ファイル | 内容 |
|---|---|
| `index.html` | アプリ本体 |
| `backend.js` | 同期と画像保存（`src/backend.js` から `npm run build` で作る） |
| `firebase-config.js` | Firebase の設定 |
| `sw.js` | オフライン対応と共有の受け取り |
| `manifest.webmanifest`, `icons/` | インストール用の情報とアイコン |
| `firestore.rules` | Firestore のセキュリティルール |

## Firebase の準備

1. [Firebase コンソール](https://console.firebase.google.com/) でプロジェクトを作る（Google アナリティクスはオフで可）
2. **Authentication** → 始める → ログイン方法で **Google** を有効にする
3. Authentication → 設定 → **承認済みドメイン** に `<GitHubのユーザー名>.github.io` を追加する
4. **Firestore Database** → データベースを作成（本番環境モード、場所は `asia-northeast1` など）
5. Firestore → **ルール** に `firestore.rules` の中身を貼り付けて公開する
6. プロジェクトの設定 → マイアプリ → ウェブ（`</>`）でアプリを追加し、表示された `firebaseConfig` を `firebase-config.js` に書く

無料プラン（Spark）で使えます。画像は Firestore に1枚ずつ保存します（1枚あたり 700KB 以下に縮小）。

## 更新するとき

`src/backend.js` を変えたら `npm install` → `npm run build` をしてから `backend.js` もコミットします。
`sw.js` の `V`（キャッシュ名）は、大きな変更のときに上げると確実に新しい版に入れ替わります。
