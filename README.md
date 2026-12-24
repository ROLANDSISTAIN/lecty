# Lecteur

Lecteur de documents personnel pour Android : sans publicité, rapide, entièrement hors ligne.

Formats lus : PDF, Word (.docx), Excel / CSV / ODS, PowerPoint (.pptx), EPUB, OpenDocument (.odt), RTF, Markdown, HTML, texte et code, JSON, images.

## Obtenir l'APK

1. Chaque envoi de code sur GitHub lance automatiquement la construction de l'APK (onglet **Actions**, environ 5 à 8 minutes).
2. Quand c'est vert, ouvre l'onglet **Releases** du dépôt et télécharge `Lecteur.apk` depuis ton téléphone.
3. Ouvre le fichier téléchargé et autorise l'installation depuis cette source si Android le demande.

La clé de signature est fixe : les nouvelles versions s’installent par-dessus l'ancienne, sans perdre tes documents récents.

## Ouvrir un fichier reçu

Touche un fichier (WhatsApp, Gmail, gestionnaire de fichiers) : Lecteur apparaît dans « Ouvrir avec ». Le menu « Partager » fonctionne aussi.

## Tester sur ordinateur

```
npm install
npm run build
npx serve www
```
