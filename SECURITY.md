# Security Policy

## Supported versions

The latest release of CFC LLM Context on the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=src-dbgr.cfc-llm-context)
is supported. A fix is published as a new release; older versions are not patched.

## Reporting a vulnerability

Please do not open a public issue for a vulnerability. Report it in private through GitHub:

<https://github.com/src-dbgr/cfc-vscode/security/advisories/new>

Say which version of the extension and of VS Code you use, the operating system, whether the
workspace was trusted, and the steps that show the problem. You get an answer in the advisory;
the fix and its disclosure are coordinated with you there.

## Scope

What the extension promises is written down in the README, under
[Security and Workspace Trust](https://github.com/src-dbgr/cfc-vscode#security-and-workspace-trust):
no shell, what a workspace that is not trusted can and cannot do, what is shown as text, and how
the bundled `cfc` is pinned. A way around one of these is a vulnerability of this repository.

A vulnerability in `cfc` itself (which files it reads, how it writes a document) is reported to
[context-file-concat](https://github.com/src-dbgr/context-file-concat/security/advisories/new).
If you cannot tell which of the two it is, report it here.
