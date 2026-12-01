'use client'

import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { fieldClassName } from '@/components/ui/form-field-styles'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface CatalogMatrixOption {
  id: string
  key: string
  name: string
}

export interface CatalogAnalysisRow {
  id: string
  reportTitle: string
  unit: string | null
  methodLabel: string | null
  excelSheet: string | null
  active: boolean
  matrixIds: string[]
}

interface SoilMatrixCatalogEditorProps {
  matrices: CatalogMatrixOption[]
  analyses: CatalogAnalysisRow[]
  onSave: (analysisId: string, matrixIds: string[]) => Promise<void>
}

function analysisLabel(analysis: CatalogAnalysisRow): string {
  return analysis.methodLabel ? `${analysis.reportTitle} (${analysis.methodLabel})` : analysis.reportTitle
}

function analysisSearchText(analysis: CatalogAnalysisRow, matrixNames: string[]): string {
  return [analysisLabel(analysis), analysis.unit ?? '', analysis.excelSheet ?? '', ...matrixNames]
    .join(' ')
    .toLowerCase()
}

export default function SoilMatrixCatalogEditor({
  matrices,
  analyses,
  onSave,
}: SoilMatrixCatalogEditorProps) {
  const [searchText, setSearchText] = useState('')
  const [editingAnalysis, setEditingAnalysis] = useState<CatalogAnalysisRow | null>(null)
  const [selectedMatrixIds, setSelectedMatrixIds] = useState<string[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const matrixNameById = useMemo(
    () => new Map(matrices.map((matrix) => [matrix.id, matrix.name])),
    [matrices]
  )

  const normalizedSearch = searchText.trim().toLowerCase()
  const visibleAnalyses = normalizedSearch
    ? analyses.filter((analysis) => {
        const matrixNames = analysis.matrixIds.map((matrixId) => matrixNameById.get(matrixId) ?? '')
        return analysisSearchText(analysis, matrixNames).includes(normalizedSearch)
      })
    : analyses

  const openEditor = (analysis: CatalogAnalysisRow) => {
    setEditingAnalysis(analysis)
    setSelectedMatrixIds(analysis.matrixIds)
    setSaveError(null)
  }

  const closeEditor = () => {
    if (isSaving) return
    setEditingAnalysis(null)
    setSaveError(null)
  }

  const toggleMatrix = (matrixId: string) => {
    setSelectedMatrixIds((current) =>
      current.includes(matrixId) ? current.filter((id) => id !== matrixId) : [...current, matrixId]
    )
  }

  const saveMatrices = async () => {
    if (!editingAnalysis) return
    setIsSaving(true)
    setSaveError(null)
    try {
      await onSave(editingAnalysis.id, selectedMatrixIds)
      setEditingAnalysis(null)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Error al guardar las matrices')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <Card className="p-4 sm:p-6">
        <label className="mb-4 block text-sm text-muted-foreground" htmlFor="catalog-search">
          Buscar por analito, unidad, hoja o matriz
          <input
            id="catalog-search"
            className={`${fieldClassName} mt-1`}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="pH, mg/Kg, foliar…"
          />
        </label>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Analito</TableHead>
                <TableHead>Unidad</TableHead>
                <TableHead>Hoja</TableHead>
                <TableHead>Matrices</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleAnalyses.map((analysis) => {
                const matrixNames = analysis.matrixIds
                  .map((matrixId) => matrixNameById.get(matrixId))
                  .filter((name): name is string => !!name)
                return (
                  <TableRow key={analysis.id}>
                    <TableCell className="font-medium">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{analysisLabel(analysis)}</span>
                        {!analysis.active ? <Badge variant="outline">Inactivo</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell>{analysis.unit ?? '—'}</TableCell>
                    <TableCell>{analysis.excelSheet ?? '—'}</TableCell>
                    <TableCell>
                      {matrixNames.length > 0 ? (
                        <div className="flex max-w-md flex-wrap gap-1">
                          {matrixNames.map((name) => (
                            <Badge key={name} variant="secondary">
                              {name}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">Sin matrices</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button type="button" variant="outline" size="sm" onClick={() => openEditor(analysis)}>
                        Editar
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
              {visibleAnalyses.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    {analyses.length === 0
                      ? 'Esta compañía todavía no tiene analitos de suelo.'
                      : 'Ningún analito coincide con la búsqueda.'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </Card>

      <Dialog open={editingAnalysis !== null} onOpenChange={(open) => { if (!open) closeEditor() }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingAnalysis ? analysisLabel(editingAnalysis) : 'Matrices'}</DialogTitle>
            <DialogDescription>
              Marca las matrices en las que este analito entra al informe. Si no marcas ninguna, se sigue importando y no sale en ningún informe.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 px-6 py-2">
            {matrices.map((matrix) => (
              <label key={matrix.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedMatrixIds.includes(matrix.id)}
                  onChange={() => toggleMatrix(matrix.id)}
                />
                {matrix.name}
              </label>
            ))}
          </div>
          {selectedMatrixIds.length === 0 ? (
            <p className="px-6 text-sm text-amber-700">Sin matrices, este analito no entra en ningún informe.</p>
          ) : null}
          {saveError ? <p className="px-6 text-sm text-red-600">{saveError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeEditor} disabled={isSaving}>
              Cancelar
            </Button>
            <Button type="button" onClick={() => void saveMatrices()} disabled={isSaving}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
