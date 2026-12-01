@extends('layouts.app')

@section('title', $setupTitle)
@section('section', $setupTitle)
@section('react-page', $setupPage)
@section('react-data', json_encode($setupData, JSON_HEX_APOS | JSON_HEX_AMP | JSON_HEX_QUOT | JSON_HEX_TAG))
