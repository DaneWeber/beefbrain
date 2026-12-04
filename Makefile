deflog:
	tail -f /tmp/devcontainer-deferred-setup.log

dev:
	pnpm run dev

check:
	pnpm format:check
	pnpm lint
	pnpm test

fix:
	pnpm format
	pnpm lint:fix

# Every sheet is made with each template, named <character>-<template>.pdf
# as the web app names its downloads. One template: make pdfs TEMPLATES=dnd35-detailed
TEMPLATES ?= dnd35-detailed dnd35-quick-reference
PDF_DIR ?= out/pdfs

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

# One sheet at a time, by its output path:
#   make out/pdfs/beefy-boys/ben-surfeit-dnd35-detailed.pdf
# Always rebuilds (FORCE), since the code changes as often as the YAML.
define PDF_RULE
$(PDF_DIR)/%-$(1).pdf: data/parties/%.bnb.yaml FORCE
	pnpm build
	@mkdir -p $$(@D)
	node packages/bnb-cli/dist/index.mjs latex $$< --template $(1) --out $$(@:.pdf=.tex) --pdf
endef
$(foreach t,$(TEMPLATES),$(eval $(call PDF_RULE,$(t))))

# Name every sheet as a target too, so shell tab-completion can offer them
# (it lists only named targets, never pattern rules or files on disk).
SHEETS := $(foreach f,$(wildcard data/parties/*/*.bnb.yaml),\
	$(foreach t,$(TEMPLATES),$(patsubst data/parties/%.bnb.yaml,$(PDF_DIR)/%-$(t).pdf,$(f))))
$(SHEETS): FORCE

.PHONY: FORCE
FORCE:
