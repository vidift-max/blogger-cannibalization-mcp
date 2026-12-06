-- Etiquetas internas do Blogger SEO Intelligence para páginas estáticas.
-- Não são enviadas ao Blogger nem alteram páginas publicadas.
ALTER TABLE pages
ADD COLUMN IF NOT EXISTS labels TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS pages_labels_gin_idx
ON pages USING GIN(labels);
