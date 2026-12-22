# Canvas Desktop

A Windows app for students who use Canvas LMS. It puts your courses, deadlines, grades and files in one window, with extras for HKUST courses.

This is an independent project. It is not affiliated with or endorsed by Instructure or HKUST.

## Features

- Dashboard, deadlines, calendar and notifications across all your courses
- Search inside every PDF and PowerPoint in a course, down to the slide
- Annotate PDFs and attach them to an open assignment
- Hand in assignments, take supported quizzes, and use discussions and the Canvas inbox
- Grade calculator with your own weights and goals
- Sync course files to a folder for offline use
- HKUST: course website sections and lecture recordings inside the course, with subtitles made on your computer

## Install

Download the setup file from [Releases](../../releases) and run it. Windows 10 or 11, 64-bit.

The installer isn't code-signed, so Windows may show a "Windows protected your PC" warning. The app doesn't update itself; install a newer release over the old one.

## Privacy

The app talks directly to your school's Canvas and collects nothing about you. It also contacts course websites you connect, HKUST's video service when you open a lecture recording, and Hugging Face once to download the speech model if you turn on subtitles. Your Canvas access token is kept in Windows Credential Manager. Synced files, notes and transcripts stay on your computer.

## Build from source

Needs Node.js, Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```powershell
npm install
./scripts/build-whisper.ps1   # once; needs CMake, Ninja, VS C++ Build Tools and the Vulkan SDK
npx tauri dev                 # run it
npx tauri build --bundles nsis
```

Tests: `npm test` and, after `npm run build`, `npm run test:desktop-ui`.

## Credits

Subtitles use [whisper.cpp](https://github.com/ggml-org/whisper.cpp). See [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
