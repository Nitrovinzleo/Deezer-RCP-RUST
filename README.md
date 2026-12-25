<div align="center">
    <h1>Deezer Discord RPC — Rust Edition</h1>
    <p>
        <a href="https://github.com/Nitrovinzleo/Deezer-RCP-RUST/releases/latest"><img alt="Download Latest Release" src="https://img.shields.io/github/v/release/Nitrovinzleo/Deezer-RCP-RUST?style=for-the-badge&label=Download&color=A238FF"></a>
        <a href="https://github.com/Nitrovinzleo/Deezer-RCP-RUST/releases/latest"><img alt="Downloads" src="https://img.shields.io/github/downloads/Nitrovinzleo/Deezer-RCP-RUST/total?style=for-the-badge&color=5865F2"></a>
        <a href="https://github.com/Nitrovinzleo/Deezer-RCP-RUST/issues"><img alt="GitHub issues" src="https://img.shields.io/github/issues/Nitrovinzleo/Deezer-RCP-RUST?style=for-the-badge"></a>
        <a href="https://github.com/Nitrovinzleo/Deezer-RCP-RUST/blob/main/LICENSE"><img alt="License MIT" src="https://img.shields.io/github/license/Nitrovinzleo/Deezer-RCP-RUST?style=for-the-badge"></a>
    </p>
    <p>
        <strong>Un portage natif en Rust + Edge WebView2 de <a href="https://github.com/CuteTenshii/deezer-discord-rpc">CuteTenshii/deezer-discord-rpc</a> : ~811 Ko en un seul <code>.exe</code> au lieu de ~320 Mo sous Electron, avec 100 % des fonctionnalités conservées.</strong>
    </p>
    <p>
        <a href="https://github.com/Nitrovinzleo/Deezer-RCP-RUST/releases/latest">Télécharger (.exe Windows)</a> ·
        <a href="#fonctionnalités">Fonctionnalités</a> ·
        <a href="#compiler-depuis-les-sources">Compiler</a> ·
        <a href="#contribuer">Contribuer</a> ·
        <a href="https://github.com/CuteTenshii/deezer-discord-rpc">Dépôt original (Electron)</a>
    </p>
</div>

---

## Crédit & Projet original

Ce projet est une réécriture native en Rust inspirée du travail de **Tenshii** sur le dépôt officiel :
👉 **[`CuteTenshii/deezer-discord-rpc`](https://github.com/CuteTenshii/deezer-discord-rpc)**

Toutes les idées produit, la logique `dzPlayer`, les icônes et l'ergonomie viennent de son projet sous licence MIT. L'objectif de ce portage est d'offrir une alternative Windows ultra-légère sans embarquer Electron ni Node.js, tout en gardant la parité fonctionnelle.

---

## Electron vs Rust Edition

| | Version originale (Electron) | **Deezer-RCP-RUST** |
|---|---|---|
| **Taille sur disque** | ~320 Mo (exécutable + Chromium + DLLs) | **~811 Ko (0,81 Mo)** — un seul `.exe` |
| **Processus principal** | Electron + Node.js (~150–300 Mo RAM) | **~25 Mo RAM** (Rust natif) + WebView2 système |
| **Rendu Deezer & DRM** | Chromium embarqué | **Edge WebView2** déjà intégré à Windows 10/11 |
| **Discord RPC** | `@xhayper/discord-rpc` (Node) | Client IPC natif Rust (`\\.\pipe\discord-ipc-0`) |
| **Démarrage** | Quelques secondes | Quasi instantané |

---

## Fonctionnalités

- **Thème dynamique selon la musique** : extrait automatiquement les couleurs dominantes de la pochette en Rust (WinHTTP + JPEG) avec 3 modes (**Désactivé**, **Subtil**, **Immersif**) et intensité réglable
- **Panneau Paramètres intégré** : accessible via le bouton engrenage dans Deezer (`Ctrl + ,`) ou depuis le menu Tray (thème dynamique, aperçu live de la palette, statut Discord, démarrage auto, fermeture dans le Tray)
- **Mise à jour instantanée** sur Discord (`Listening to Deezer`) via `dzPlayer` + `MutationObserver`
- **Rich Presence complet** : titre, artiste(s), nom & pochette d'album, barre de progression / durée
- **Liens cliquables** vers le titre, l'artiste et l'album + bouton **"Play on Deezer"** *(visible par les autres utilisateurs, limitation Discord)*
- **Bloqueur de pubs & télémétrie intégré** (`deezer.adConfig`, Google Analytics, Sentry)
- **Menu System Tray complet** :
  - Contrôles lecteur : Previous, Play/Pause, Next, Shuffle, Repeat (`Off` / `All` / `One`)
  - Choix du **Status name** (5 modes) et du **Tooltip text** (5 modes)
  - Option **Don't close to tray**
  - Option **Launch at startup** (registre Windows `HKCU\...\Run`)
- **Boutons de miniature Windows (Thumbar)** : Précédent / Lecture-Pause / Suivant dans l'aperçu barre des tâches
- **Support complet** : morceaux, radios, MP3 personnels, podcasts, connexions OAuth (Google / Apple / Facebook)
- **Instance unique** : relancer l'app ramène la fenêtre déjà ouverte au premier plan

---

## Téléchargement & Installation (Windows 10 / 11)

| Plateforme | Téléchargement |
|---|---|
| **Windows (x64)** | [Télécharger `DeezerDiscordRPC-Rust-win-x64.exe`](https://github.com/Nitrovinzleo/Deezer-RCP-RUST/releases/latest) |

1. Télécharge `DeezerDiscordRPC-Rust-win-x64.exe` depuis la page [Releases](https://github.com/Nitrovinzleo/Deezer-RCP-RUST/releases/latest).
2. Lance l'exécutable (aucune installation requise — Edge WebView2 est déjà préinstallé sur Windows 10/11).
3. Connecte-toi à ton compte Deezer (ta session est sauvegardée localement dans `%APPDATA%\deezer-discord-rpc-rs\`).

---

## Compiler depuis les sources

### Prérequis (Windows)
- [Rustup](https://rustup.rs/) (`stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools (workload **C++ / VCTools** + Windows SDK)

### Build Release optimisé (LTO + strip)

```powershell
git clone https://github.com/Nitrovinzleo/Deezer-RCP-RUST.git
cd Deezer-RCP-RUST
cargo build --release
```

Le binaire autonome est généré dans `target\release\deezer-discord-rpc-rs.exe` (~811 Ko).

---

## Contribuer

Ce projet m'intéresse beaucoup et toutes les contributions sont les bienvenues ! Que tu fasses du Rust depuis longtemps ou que tu découvres l'écosystème (`tao`, `wry`, Win32 API), n'hésite pas à participer :

- **Signaler un bug ou proposer une idée** : ouvre une [Issue](https://github.com/Nitrovinzleo/Deezer-RCP-RUST/issues/new)
- **Proposer une amélioration** : fork le dépôt, crée une branche et ouvre une **Pull Request**

Idées d'évolutions ouvertes :
- Support Linux (WebKitGTK) et macOS (WKWebView)
- Filtre réseau WebView2 natif (`WebResourceRequested`) en complément du bloqueur JS
- Page hors-ligne personnalisée et vérification auto des mises à jour GitHub
- Raccourcis média globaux configurables

---

## Licence

Distribué sous licence **MIT** — voir [LICENSE](LICENSE).
Basé sur [`CuteTenshii/deezer-discord-rpc`](https://github.com/CuteTenshii/deezer-discord-rpc) (MIT).
