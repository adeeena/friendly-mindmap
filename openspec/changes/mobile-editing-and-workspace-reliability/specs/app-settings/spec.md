# Spec Delta

## Purpose

Provides accessible application-wide settings independently of individual boards and screen size.

## ADDED Requirements

### Requirement: Mobile settings layout
The settings interface SHALL fit and remain operable on phone and tablet viewports, including when a virtual keyboard is open. Its controls, close action, and content SHALL remain reachable without horizontal page scrolling.

#### Scenario: Phone settings
- **WHEN** a user opens Settings at a 375 CSS pixel viewport width
- **THEN** the tabs, selected setting controls, and close action are visible or reachable by vertical scrolling

#### Scenario: Short viewport
- **WHEN** Settings is open and available viewport height decreases
- **THEN** its content remains vertically scrollable and its close action remains accessible
