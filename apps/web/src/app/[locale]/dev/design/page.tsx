"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Brain, FolderOpen, Link2, Plus } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  AnnouncementBanner,
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Slider,
  StatTile,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@hindsight-os/ui";
import { ThemeToggle } from "@/components/theme-toggle";

/** A labelled slice of the showcase. Keeps each primitive group visually separated. */
function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-6">{children}</CardContent>
    </Card>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

function StatRow() {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <StatTile
        label="Memories"
        value={244200}
        trend="+4.1%"
        trendDirection="up"
        icon={<Brain />}
        iconBadgeClassName="bg-info/10 text-info-text"
      />
      <StatTile
        label="Documents"
        value={1180}
        icon={<FolderOpen />}
        iconBadgeClassName="bg-chart-observations/10 text-chart-observations"
      />
      <StatTile
        label="Links"
        value={53000}
        trend="-2%"
        trendDirection="down"
        icon={<Link2 />}
        iconBadgeClassName="bg-chart-semantic/10 text-chart-semantic"
      />
    </div>
  );
}

function ButtonsAndBadges() {
  return (
    <Section title="Buttons and badges" description="Every button, badge, and avatar variant in the kit.">
      <Row>
        <Button>Default</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="link">Link</Button>
        <Button variant="destructive">Destructive</Button>
        <Button variant="gradient">Primary action</Button>
        <IconButton aria-label="Add item" variant="outline">
          <Plus />
        </IconButton>
      </Row>
      <Row>
        <Badge>Default</Badge>
        <Badge variant="success" dot>
          Healthy
        </Badge>
        <Badge variant="warning" dot>
          Degraded
        </Badge>
        <Badge variant="destructive">Failed</Badge>
        <Badge variant="info">Indexing</Badge>
        <Badge variant="neutral">Idle</Badge>
        <Badge variant="outline">Draft</Badge>
      </Row>
      <Row>
        <Avatar name="Ada Lovelace" size="xs" />
        <Avatar name="Grace Hopper" size="sm" />
        <Avatar name="Alan Turing" size="md" />
        <Avatar name="Katherine Johnson" size="lg" />
      </Row>
    </Section>
  );
}

function FormControls() {
  const [sliderValue, setSliderValue] = useState<number[]>([40]);

  return (
    <Section title="Form controls" description="Inputs, selection, and loading states.">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="showcase-name">Agent name</Label>
          <Input id="showcase-name" placeholder="Researcher" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="showcase-model">Model</Label>
          <Select>
            <SelectTrigger id="showcase-model">
              <SelectValue placeholder="Pick a model" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="opus">Opus</SelectItem>
              <SelectItem value="sonnet">Sonnet</SelectItem>
              <SelectItem value="haiku">Haiku</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="showcase-brief">Brief</Label>
        <Textarea id="showcase-brief" placeholder="What should this agent remember?" />
      </div>

      <Row>
        <div className="flex items-center gap-2">
          <Checkbox id="showcase-notify" />
          <Label htmlFor="showcase-notify">Email me updates</Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="showcase-autorun" />
          <Label htmlFor="showcase-autorun">Auto-run</Label>
        </div>
      </Row>

      <RadioGroup defaultValue="semantic" className="flex gap-6">
        <div className="flex items-center gap-2">
          <RadioGroupItem value="semantic" id="showcase-semantic" />
          <Label htmlFor="showcase-semantic">Semantic</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="keyword" id="showcase-keyword" />
          <Label htmlFor="showcase-keyword">Keyword</Label>
        </div>
      </RadioGroup>

      <div className="flex flex-col gap-2">
        {/* Radix names the thumb, not a form control, so the label is referenced by id. */}
        <Label id="showcase-threshold-label">Relevance threshold</Label>
        <Slider aria-labelledby="showcase-threshold-label" value={sliderValue} onValueChange={setSliderValue} max={100} step={1} />
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="pt-3 text-[13px] leading-[19px] text-muted-foreground">
          The overview tab holds the summary surface.
        </TabsContent>
        <TabsContent value="activity" className="pt-3 text-[13px] leading-[19px] text-muted-foreground">
          The activity tab holds the recent event stream.
        </TabsContent>
      </Tabs>

      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-72" />
      </div>
    </Section>
  );
}

function Overlays() {
  const [commandOpen, setCommandOpen] = useState(false);

  return (
    <Section title="Overlays" description="Dialogs, sheets, menus, tooltips, and the command palette.">
      <Row>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Open dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create a project</DialogTitle>
              <DialogDescription>Projects group tasks so work stays scoped to one effort.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline">Cancel</Button>
              <Button>Create</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline">Open alert dialog</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this project?</AlertDialogTitle>
              <AlertDialogDescription>Every task in the project is removed. This cannot be undone.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction>Delete</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline">Open sheet</Button>
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>Run details</SheetTitle>
              <SheetDescription>Side panels carry the detail view for a selected row.</SheetDescription>
            </SheetHeader>
          </SheetContent>
        </Sheet>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">Open popover</Button>
          </PopoverTrigger>
          <PopoverContent className="text-[13px] leading-[19px]">
            Popovers hold a small, focused control cluster.
          </PopoverContent>
        </Popover>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Open menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem>Rerun</DropdownMenuItem>
            <DropdownMenuItem>Archive</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* TooltipProvider lives in the root layout. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline">Hover for tooltip</Button>
          </TooltipTrigger>
          <TooltipContent>Tooltips explain an unlabelled control.</TooltipContent>
        </Tooltip>

        <Button variant="outline" onClick={() => setCommandOpen(true)}>
          Open command palette
        </Button>
      </Row>

      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Search commands" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Navigate">
            <CommandItem>Go to memories</CommandItem>
            <CommandItem>Go to documents</CommandItem>
            <CommandItem>Go to runs</CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </Section>
  );
}

function RunsTable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent runs</CardTitle>
        <CardDescription>The table primitive with status badges.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Agent</TableHead>
              <TableHead>Title</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Researcher</TableCell>
              <TableCell>Summarize the Q3 retro</TableCell>
              <TableCell>
                <Badge variant="success" dot>
                  Succeeded
                </Badge>
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Indexer</TableCell>
              <TableCell>Backfill the document store</TableCell>
              <TableCell>
                <Badge variant="warning">Running</Badge>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
      <CardFooter className="text-[11px] text-muted-foreground">Showing 2 of 2 runs.</CardFooter>
    </Card>
  );
}

export default function DesignShowcasePage() {
  const t = useTranslations("design");
  const [outageVisible, setOutageVisible] = useState(true);

  return (
    <div className="min-h-dvh">
      <AnnouncementBanner
        title="Announcement"
        description="The only place the banner gradient appears."
      />
      {outageVisible ? (
        <AnnouncementBanner
          tone="warning"
          title="Sample warning banner"
          description="A static example of the warning tone. The live outage banner sits at the top of the app shell."
          onDismiss={() => setOutageVisible(false)}
        />
      ) : null}

      <main className="mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-10 xl:max-w-[1280px] 2xl:max-w-[1440px]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("title")}</h1>
            <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
          </div>
          <ThemeToggle />
        </div>

        {/* The warning banner is dismissible, so the showcase needs a way back to it. */}
        {outageVisible ? null : (
          <div>
            <Button variant="outline" onClick={() => setOutageVisible(true)}>
              Show sample warning banner
            </Button>
          </div>
        )}

        <StatRow />
        <ButtonsAndBadges />
        <FormControls />
        <Overlays />
        <RunsTable />

        {/* `Command` outside a dialog: the same list rendered inline. */}
        <Card>
          <CardHeader>
            <CardTitle>Inline command list</CardTitle>
            <CardDescription>The command primitive without its dialog wrapper.</CardDescription>
          </CardHeader>
          <CardContent>
            <Command className="border border-border">
              <CommandInput placeholder="Filter" />
              <CommandList>
                <CommandEmpty>No results.</CommandEmpty>
                <CommandGroup heading="Recent">
                  <CommandItem>Open the latest run</CommandItem>
                  <CommandItem>Open the memory browser</CommandItem>
                  <CommandItem>Open settings</CommandItem>
                </CommandGroup>
              </CommandList>
            </Command>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
