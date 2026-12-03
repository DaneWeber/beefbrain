# bnb-cli

> Command-line interface for BeefBrain character management

**Status**: ✅ Working

## Overview

A simple command-line tool for validating, calculating, and formatting TTRPG character YAML files. Perfect for Git workflows, scripting, and automation.

Combine this with Git and your favorite text editor, and you have everything you need to manage TTRPG characters in a version-controlled, human-readable format.

## Installation

The package isn't published to npm. Inside this monorepo, build it and run the bundle directly:

```bash
pnpm build   # from the repo root
node packages/bnb-cli/dist/index.mjs gimli.yaml
```

The package declares a `bnb` bin, so `pnpm link --global` from `packages/bnb-cli` puts `bnb` on your
PATH; the examples below assume that.

## Usage

### Validate and Format

```bash
bnb gimli.yaml
# Checks that the file parses as YAML and prints it formatted to stdout
# Exit code 0 = parses, 1 = YAML syntax error or unreadable file
```

### Calculate Derived Fields

```bash
bnb gimli.yaml --calc
# Calculates all derived fields (modifiers, bonuses, etc.)
# Prints complete YAML to stdout
# Warns on stderr when distributed skill points don't match those available
```

### Update Files In Place

```bash
bnb gimli.yaml --write
# Updates the file with calculated fields
# Useful after manually editing base stats
```

### Add Missing Core Skills

```bash
bnb gimli.yaml --add-missing --write
# Adds any D&D 3.5 core skills the character is missing, then calculates
# Existing skills keep their ranks and bonuses, but gain a forgotten acp
# (armor-penalty skills) or not-trained: .nan (trained-only, no ranks)
```

### Common Workflows

**After editing a character:**

```bash
bnb data/parties/*/*.bnb.yaml --write
# Update all character files (any number of files may be given)
```

**Pre-commit validation:**

```bash
for file in data/parties/*/*.bnb.yaml; do
  bnb "$file" > /dev/null || exit 1
done
```

**View changes before committing:**

```bash
bnb gimli.yaml --calc | diff gimli.yaml -
```

### Generate LaTeX and PDF Character Sheets

```bash
bnb latex gimli.yaml --template dnd35-streamlined --out gimli.tex
bnb latex gimli.yaml --template dnd35-detailed --out gimli.tex --pdf
bnb latex gimli.yaml --template-file my-sheet.tex --out gimli.tex
bnb latex --list-templates
```

The default template is `dnd35-detailed`. `make pdfs` at the repo root builds every character in
`data/parties/` with the detailed and quick-reference templates into `out/pdfs/`.

## Options

- **(no options)**: Validate and print formatted YAML
- `--calc`: Calculate derived fields and print
- `--write`: Calculate and update file in place
- `--add-missing`: Add expected fields that are missing (currently the D&D 3.5
  core skills); combine with `--calc` or `--write`
- `--help`: Show help message

`latex` subcommand (`bnb latex <file.yaml> [options]`):

- `--template <key>`: Built-in template key (default: `dnd35-detailed`)
- `--template-file <path>`: Custom `.tex` template file
- `--out <path>`: Output `.tex` path (default: `<file>.tex`)
- `--pdf`: Compile a PDF as well (needs `lualatex`; see `pnpm doctor:latex`)
- `--pdf-out <path>`: Output `.pdf` path (default: `<out>.pdf`)
- `--list-templates`: Print available built-in template keys

## Use Cases

- **Version Control**: Keep character files in Git with automatic formatting
- **Batch Updates**: Update all characters after a rule change
- **Validation**: Check files before committing
- **CI/CD**: Validate character files in automated pipelines
- **Scripting**: Integrate into character management workflows

## Dependencies

- [bnb-core](../bnb-core/README.md) - Core calculation and validation library
- [bnb-latex](../bnb-latex/README.md) - Shared LaTeX/PDF rendering package

## Testing

```bash
pnpm build # Build CLI distribution used by integration tests
pnpm test  # Run all tests
```

**Current Status**: ✅ Integration tests in place

Current suite covers:

1. CLI argument parsing and help behavior
2. Validation and calculation flows (`--calc`, `--write`)
3. File error handling and multi-file processing
4. Output behavior and edge cases

**Possible additions:**

1. Snapshot tests for output formatting
2. Permission-error scenarios

## Next Steps

1. **Watch mode**: Auto-format on file changes
2. **Diff mode**: Show what would change without writing
3. **Verbose mode**: Detailed calculation output for debugging
4. **Better arg parsing**: Consider Commander.js for subcommands
5. **Output formats**: JSON output option for scripting
6. **Schema selection**: `--schema dnd35|mnm3` flag

## Examples

### Git Pre-commit Hook

```bash
#!/bin/bash
# .git/hooks/pre-commit
for file in $(git diff --cached --name-only | grep '\.bnb\.yaml$'); do
  bnb "$file" > /dev/null || exit 1
done
```

### Makefile Integration

```makefile
.PHONY: validate update

validate:
	@for file in data/parties/*/*.bnb.yaml; do \
		bnb "$$file" > /dev/null || exit 1; \
	done

update:
	@bnb data/parties/*/*.bnb.yaml --write
```

## License

MIT
