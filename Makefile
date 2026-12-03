deflog:
	tail -f /tmp/devcontainer-deferred-setup.log

dev:
	pnpm run dev

check:
	pnpm format:check
	pnpm lint
	pnpm test

# Every sheet is made with each template, named <character>-<template>.pdf
# as the web app names its downloads. One template: make pdfs TEMPLATES=dnd35-detailed
TEMPLATES ?= dnd35-detailed dnd35-quick-reference
PDF_DIR ?= out/pdfs

fix:
	pnpm format:fix
	pnpm lint:fix

pdfs:
	pnpm build
	@failed=0; \
	for f in data/parties/*/*.bnb.yaml; do \
		party=$$(basename $$(dirname "$$f")); \
		name=$$(basename "$$f" .bnb.yaml); \
		mkdir -p "$(PDF_DIR)/$$party"; \
		for template in $(TEMPLATES); do \
			node packages/bnb-cli/dist/index.mjs latex "$$f" --template $$template \
				--out "$(PDF_DIR)/$$party/$$name-$$template.tex" --pdf \
				|| { echo "FAILED: $$f ($$template)"; failed=1; }; \
		done; \
	done; \
	echo "PDFs written to $(PDF_DIR)/"; \
	exit $$failed

# One PDF per character: the character sheet, then the spell prep/cast tracker
# and spellbook from dnd354ever's bnb-spellbook (non-casters get the sheet
# alone), joined with qpdf into <character>-packet.pdf.
# Pin the spellbook version by adding it to package.json and using
# `pnpm exec bnb-spellbook` as SPELLBOOK.
SPELLBOOK ?= pnpm dlx github:DaneWeber/dnd354ever\#spellbook-cli
PACKET_SHEET ?= dnd35-detailed

packets:
	pnpm build
	@failed=0; \
	for f in data/parties/*/*.bnb.yaml; do \
		party=$$(basename $$(dirname "$$f")); \
		name=$$(basename "$$f" .bnb.yaml); \
		dir="$(PDF_DIR)/$$party"; \
		mkdir -p "$$dir"; \
		sheet="$$dir/$$name-$(PACKET_SHEET).pdf"; \
		node packages/bnb-cli/dist/index.mjs latex "$$f" --template $(PACKET_SHEET) \
			--out "$$dir/$$name-$(PACKET_SHEET).tex" --pdf \
			|| { echo "FAILED: $$f sheet"; failed=1; continue; }; \
		rm -f "$$dir/$$name"-spellbook*.pdf; \
		$(SPELLBOOK) "$$f" --out "$$dir" || { echo "FAILED: $$f spellbook"; failed=1; continue; }; \
		spellbooks=$$(ls "$$dir/$$name"-*spellbook*.pdf 2>/dev/null); \
		qpdf --empty --pages "$$sheet" $$spellbooks -- "$$dir/$$name-packet.pdf" \
			|| { echo "FAILED: $$f merge"; failed=1; }; \
	done; \
	echo "Packets written to $(PDF_DIR)/"; \
	exit $$failed
